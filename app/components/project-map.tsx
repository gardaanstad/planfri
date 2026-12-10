"use client";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type maplibregl from "maplibre-gl";
import "./project-map.css";
import { useTheme } from "./theme-toggle";
import { Building2, Info, Layers, LoaderCircle, Minus, Plus, Telescope, X } from "lucide-react";
import {
  categoryLabels,
  finishYear,
  cities,
  isDistrict,
  dotZoomOf,
  lineMidpoint,
  norwayBounds,
  type Point,
  type ListProject,
  type Status,
  statusOrder,
  statuses,
  transportMode,
  type ViewBounds,
} from "../lib/data";
import { projectPoints } from "../lib/project-filters";
import { isUncertain } from "../lib/time-travel";
import {
  type MapView,
  storedMapView,
  storeMapView,
} from "../lib/explore-state";
import {
  formatLength,
  formatRef,
  type OsmCandidate,
  osmColors,
  osmModeLabels,
  osmStatusLabels,
} from "../lib/osm-candidates";
import {
  allFamilies,
  lengthOf,
  lineFamilies,
  pixel,
  simplifyWorld,
  toLatLng,
  toWorld,
  type SnapNetwork,
  type Spot,
  type XY,
} from "../lib/osm-snap";
import type { SnapStatus } from "../lib/osm-snap-source";
import { cx } from "../lib/cn";
import {
  extentPoints,
  inMapGroup,
  mapGroupExtent,
  mapGroupKind,
  mapGroups,
  placeCenter,
  placeExtent,
} from "../lib/places";
import { mobileQuery, reducedMotion, useMediaQuery } from "../lib/media";
import ActionSheet, { SwitchTrack, type SheetAction } from "./action-sheet";
import { Radio } from "./choice-mark";
import { useDropdownShield } from "./dropdown-shield";
import {
  iconButton,
  mapControlButton,
  mapControlDivider,
  mapControls,
} from "../lib/ui";
import type { SectionLine } from "../lib/entur";
import { speedScale, speedUnknown, type TransitLine, type TransitMode } from "../lib/transit";
import { mirroredSvg } from "./project-canvas";
import {
  addRoadSign,
  isRoadSigns,
  placeRoadSigns,
  roadSignSources,
  withRoadSignsOrdered,
  withRoads,
} from "./road-style";
import type { TransitMarks } from "./transit-state";

/**
 * The transit layer's map code (its style, marks, vehicles and tooltips),
 * loaded only once the layer is turned on: the map costs nothing more
 * while it's off.
 */
type TransitKit = typeof import("./transit-map");
let transitCode: Promise<TransitKit> | null = null;
const loadTransitKit = () => (transitCode ??= import("./transit-map"));

/**
 * Snapping's tile reader (vector tiles, pbf), loaded once a drawing snaps:
 * the map costs nothing more without it.
 */
type SnapKit = typeof import("../lib/osm-snap-source");
let snapCode: Promise<SnapKit> | null = null;
let snapLoaded: SnapKit | null = null;
const loadSnapKit = () =>
  (snapCode ??= import("../lib/osm-snap-source").then((kit) => (snapLoaded = kit)));

type MapLayer = "standard" | "streets" | "osm";

// Selected lines draw heavier, areas only fill deeper; shared by the first
// render and selection.
// An area proposed draws dotted; planned or later, solid.
/** Leaflet's own hooks for a view change, which `fly` drives frame by frame. */
type Mover = L.Map & {
  _stop(): void;
  _flyToFrame?: number;
  _moveStart(zoomChanged: boolean, noMoveStart: boolean): void;
  _move(center: L.LatLng, zoom: number, data?: object): void;
  _moveEnd(zoomChanged: boolean): void;
  _getBoundsCenterZoom(
    bounds: L.LatLngBounds,
    options: L.FitBoundsOptions,
  ): { center: L.LatLng; zoom: number };
};
/** Leaves at full speed and settles gently, sharper than Leaflet's own curve. */
const easeOut = (t: number) => 1 - (1 - t) ** 4;
/**
 * Leaflet's `flyTo`, along the same path out and back in, but most of the way
 * is covered at once and the rest settles, so the zoom feels quick.
 */
function fly(leaflet: L.Map, target: L.LatLng, zoom: number, duration: number) {
  const map = leaflet as Mover;
  map._stop();
  const from = map.project(map.getCenter());
  const to = map.project(target);
  const size = map.getSize();
  const startZoom = map.getZoom();
  const w0 = Math.max(size.x, size.y);
  const w1 = w0 * map.getZoomScale(startZoom, zoom);
  const u1 = to.distanceTo(from) || 1;
  const rho = 1.42;
  const rho2 = rho * rho;
  const r = (end: boolean) => {
    const b =
      (w1 * w1 - w0 * w0 + (end ? -1 : 1) * rho2 * rho2 * u1 * u1) /
      (2 * (end ? w1 : w0) * rho2 * u1);
    const sq = Math.sqrt(b * b + 1) - b;
    return sq < 1e-9 ? -18 : Math.log(sq);
  };
  const r0 = r(false);
  const path = (r(true) - r0) / rho;
  const width = (s: number) => w0 * (Math.cosh(r0) / Math.cosh(r0 + rho * s));
  const along = (s: number) =>
    (w0 * (Math.cosh(r0) * Math.tanh(r0 + rho * s) - Math.sinh(r0))) / rho2;
  const start = performance.now();
  const frame = () => {
    const t = (performance.now() - start) / (duration * 1000);
    if (t >= 1) {
      map._flyToFrame = undefined;
      map._move(target, zoom);
      map._moveEnd(true);
      return;
    }
    map._flyToFrame = L.Util.requestAnimFrame(frame);
    const s = easeOut(t) * path;
    map._move(
      map.unproject(from.add(to.subtract(from).multiplyBy(along(s) / u1)), startZoom),
      map.getScaleZoom(w0 / width(s), startZoom),
      { flyTo: true },
    );
  };
  map._moveStart(true, false);
  frame();
}
// Leaflet clips each shape to the view whenever the map settles, so a
// clipped line starts somewhere new and its dashes and stripes restart
// there, jumping along it. Drawn whole, a shape starts at its first point
// at every redraw and its pattern stays put.
L.Polyline.mergeOptions({ noClip: true });
// Each path's own stroke and fill opacity, as properties CSS can multiply
// (see project-map.css): faded projects dim their stroke and fill rather
// than take an `opacity` of their own, which makes each of them a group
// Firefox composites apart on every frame of a pan.
{
  const svg = L.SVG.prototype as unknown as {
    _updateStyle(layer: L.Path & { _path: SVGElement }): void;
  };
  const updateStyle = svg._updateStyle;
  svg._updateStyle = function (layer) {
    updateStyle.call(this, layer);
    const { opacity = 1, fillOpacity = 0.2 } = layer.options;
    layer._path.style.setProperty("--stroke-opacity", String(opacity));
    layer._path.style.setProperty("--fill-opacity", String(fillOpacity));
  };
}
// An area's edge is dotted while proposed, and solid once planned, as
// under construction.
const areaDashes: Partial<Record<Status, string>> = {
  // Round caps add the stroke width to each dash: short dashes, wide gaps.
  proposed: "3, 9",
};
// A proposal's line is dashed in its neutral grey, whatever its kind:
// plainer and quieter than a line decided on. Square ends, so the dashes
// are as long as they say.
const proposedDashes = "7, 5";

/** A status colour a little more vivid, for an alignment under the pointer. */
const brighter = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  const h =
    d === 0
      ? 0
      : max === r
        ? ((g - b) / d + 6) % 6
        : max === g
          ? (b - r) / d + 2
          : (r - g) / d + 4;
  return `hsl(${Math.round(h * 60)} ${Math.round(Math.min(1, s + 0.25) * 100)}% ${Math.round(Math.min(1, l + 0.04) * 100)}%)`;
};
const lineWeight = (selected: boolean) => (selected ? 5 : 3.5);
/** Every area's edge, a district's too: a thin line. */
const areaWeight = (selected: boolean) => (selected ? 2 : 1.25);
const shapeStyle = (line: boolean, selected: boolean) => ({
  weight: line ? lineWeight(selected) : areaWeight(selected),
  fillOpacity: selected ? 0.34 : 0.2,
});
const dotRadius = (selected: boolean) => (selected ? 8 : 6);
// Once decided on, a line's shape says its kind and its colour its status,
// solid. A road is a double line, its status colour either side of a core
// in the base map's tone; a railway, metro or tramway a band of its colour
// with short dashes in that tone down its middle, as maps draw railways;
// anything else a plain line. Each over a soft casing in the map's tone.
const roadWeight = (selected: boolean) => (selected ? 9.5 : 8);
const railWeight = (selected: boolean) => (selected ? 6.5 : 5);
/** A railway's dashes, a little longer than the band is wide. */
const railDashes = "6, 5";
/** A line's kind, once decided on: a proposal is drawn plain. */
const lineMode = (project: ListProject) =>
  project.geometryType === "line" && project.status !== "proposed"
    ? transportMode(project.categories)
    : null;
/** A road's core, or a railway's dashes, inside its band. */
const lineInlay = (selected: boolean, mode: "road" | "rail") =>
  mode === "road"
    ? { weight: roadWeight(selected) - 4.5 }
    : { weight: railWeight(selected) - 3, dashArray: railDashes };
// A district (Byutviklingsområde) covers many projects, so it draws as a
// boundary: a thin line and a soft band inside it, never a fill or dashes.
// The whole area inside takes the pointer.
const districtBand = (selected: boolean) => ({
  weight: selected ? 20 : 14,
  opacity: selected ? 0.3 : 0.2,
});
const projectStyle = (project: ListProject, selected: boolean) => {
  if (isDistrict(project))
    return { weight: areaWeight(selected), fillOpacity: 0 };
  const base = shapeStyle(project.geometryType === "line", selected);
  const mode = lineMode(project);
  if (mode === "road") return { ...base, weight: roadWeight(selected) };
  if (mode === "rail") return { ...base, weight: railWeight(selected) };
  return base;
};

/** How much of a line's length lies within `view`, from 0 to 1. */
const lineInSight = (points: L.Point[], view: L.Bounds) => {
  let total = 0;
  let inside = 0;
  for (let index = 1; index < points.length; index++) {
    const a = points[index - 1];
    const b = points[index];
    total += a.distanceTo(b);
    const clipped = L.LineUtil.clipSegment(a, b, view);
    if (clipped) inside += clipped[0].distanceTo(clipped[1]);
  }
  return total ? inside / total : 0;
};

const polygonArea = (points: L.Point[]) =>
  Math.abs(
    points.reduce((sum, a, index) => {
      const b = points[(index + 1) % points.length];
      return sum + a.x * b.y - b.x * a.y;
    }, 0),
  ) / 2;

/** How much of an area lies within `view`, from 0 to 1. */
const areaInSight = (points: L.Point[], view: L.Bounds) => {
  const total = polygonArea(points);
  if (!total) return 0;
  return polygonArea(L.PolyUtil.clipPolygon(points, view)) / total;
};

type DotRenderer = L.SVG & {
  _layers: Record<string, L.CircleMarker & { _point: L.Point; _path: SVGElement }>;
  _reset(): void;
  _onZoom(): void;
  _onAnimZoom(event: L.ZoomAnimEvent): void;
};

type PanRenderer = L.Renderer & {
  _bounds?: L.Bounds;
  _zoom?: number;
  _update(): void;
};

/**
 * An SVG renderer for dots that keep their size while the map zooms, like
 * markers. Leaflet's own scales its drawing until the zoom ends, which blows
 * a dot up into a blurry disc while the map zooms in to a project.
 */
function dotSvg(map: L.Map, baseCanvas: () => HTMLElement | undefined) {
  const pane =
    map.getPane("projectDots") ??
    map.createPane("projectDots", map.getPane("overlayPane"));
  // Over the shapes, in the overlay pane so their styles still apply.
  pane.style.zIndex = "1";
  const renderer = L.svg({ pane: "projectDots" }) as DotRenderer;
  const dots = () => Object.values(renderer._layers);
  let frame = 0;
  const settle = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    pane.classList.remove("is-following");
    pane.style.removeProperty("--zoom-progress");
  };
  // Flying and pinching: redrawn at the new scale on every frame.
  renderer._onZoom = () => {
    settle();
    renderer._reset();
    for (const dot of dots()) dot._path.style.transform = "";
  };
  // An animated zoom: each dot slides to where it lands, with the base map.
  renderer._onAnimZoom = ({ center, zoom }) => {
    const internal = map as unknown as {
      _latLngToNewLayerPoint(at: L.LatLng, zoom: number, center: L.LatLng): L.Point;
    };
    settle();
    const canvas = baseCanvas();
    for (const dot of dots()) {
      const offset = internal
        ._latLngToNewLayerPoint(dot.getLatLng(), zoom, center)
        .subtract(dot._point);
      dot._path.style.transform = canvas
        ? `translate(calc(var(--zoom-progress) * ${offset.x}px), calc(var(--zoom-progress) * ${offset.y}px))`
        : `translate(${offset.x}px, ${offset.y}px)`;
    }
    // Without a base map, the dots' own transitions keep Leaflet's timing.
    if (!canvas) return;
    // The base map's zoom runs off the main thread and only starts once the
    // frame that begins it is painted, which with many dots on the map is
    // well after the zoom began: dots on transitions of their own got there
    // first. They follow the base map's transition instead, frame by frame.
    pane.classList.add("is-following");
    pane.style.setProperty("--zoom-progress", "0");
    const follow = () => {
      const transition = canvas
        .getAnimations()
        .find(
          (animation) =>
            animation instanceof CSSTransition && animation.transitionProperty === "transform",
        );
      // Not begun yet, or ended: Leaflet settles the dots when the zoom ends.
      const progress = transition
        ? (transition.effect?.getComputedTiming().progress ?? 0)
        : Number(pane.style.getPropertyValue("--zoom-progress")) > 0 ? 1 : 0;
      pane.style.setProperty("--zoom-progress", String(progress));
      frame = requestAnimationFrame(follow);
    };
    frame = requestAnimationFrame(follow);
  };
  const remove = renderer.remove.bind(renderer);
  renderer.remove = () => {
    settle();
    return remove();
  };
  return renderer;
}
/**
 * Districts draw in a pane under every other project, so a project inside
 * one still takes the click. Each district's band is clipped to its own
 * outline, so it shades the inside of the boundary only.
 */
function districtSvg(map: L.Map) {
  // In the overlay pane so its styles apply, beneath the projects' drawing.
  const { renderer, remove } = mirroredSvg(map, "projectDistricts", "-1");
  let next = 0;
  const clipInside = (band: L.Path, outline: SVGElement) => {
    const svg = outline.ownerSVGElement;
    const element = band.getElement();
    if (!svg || !element) return;
    const ns = "http://www.w3.org/2000/svg";
    const defs =
      svg.querySelector(":scope > defs") ??
      svg.insertBefore(document.createElementNS(ns, "defs"), svg.firstChild);
    // The outline keeps the one id: renaming it would leave earlier clips
    // pointing at nothing, which hides what they clip.
    const id = `district-${++next}`;
    if (!outline.id) outline.id = `${id}-outline`;
    const clip = document.createElementNS(ns, "clipPath");
    clip.id = `${id}-clip`;
    const use = document.createElementNS(ns, "use");
    use.setAttribute("href", `#${outline.id}`);
    clip.append(use);
    defs.append(clip);
    element.setAttribute("clip-path", `url(#${clip.id})`);
    band.on("remove", () => clip.remove());
  };
  return { renderer, clipInside, remove };
}
// At or below this zoom, groups may merge into a whole part of the country.
const partZoom = 6.5;
// Below this zoom nearby projects group together.
const clusterZoom = 11;
// Screen distance within which projects join a group.
const clusterRadius = 44;
// Alignments only group once they're this short on screen.
const clusterLineExtent = 64;

function clusterIcon(count: number, city?: string) {
  const size = count < 10 ? 32 : count < 50 ? 38 : 44;
  // A group standing for a city: its name and count in a pill, centred on
  // the group by CSS, as its width follows the name.
  if (city) {
    const pill = document.createElement("span");
    const name = document.createElement("b");
    name.textContent = city;
    const badge = document.createElement("i");
    badge.textContent = String(count);
    pill.append(name, badge);
    return L.divIcon({ className: "project-cluster is-named", iconSize: undefined, html: pill });
  }
  return L.divIcon({
    className: "project-cluster",
    iconSize: [size, size],
    html: `<span>${count}</span>`,
  });
}
// Sticky tooltips follow the pointer instead of pinning to the shape's centre.
const tooltipOptions: L.TooltipOptions = {
  sticky: true,
  direction: "top",
  offset: [0, -10],
  className: "project-tooltip",
};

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
    statuses[project.status].label +
      (isUncertain(project) ? " (usikkert)" : ""),
    finishYear(project),
  ]
    .filter(Boolean)
    .join(" · ");
  tooltip.append(title, meta);
  return tooltip;
}

const layerOptions: ReadonlyArray<{
  value: MapLayer;
  label: string;
  swatch: string;
}> = [
  {
    value: "standard",
    label: "Oversiktskart",
    swatch:
      "bg-[linear-gradient(32deg,#e0e9d4_0_35%,white_35%_45%,#e9e4d8_45%_65%,#d4e4e0_65%)] saturate-[0.3] dark:bg-[linear-gradient(32deg,#1d201e_0_35%,#3b3e3c_35%_45%,#252826_45%_65%,#161a1c_65%)]",
  },
  {
    value: "streets",
    label: "Gatekart",
    swatch:
      "bg-[repeating-linear-gradient(36deg,transparent_0_8px,#fff_8px_11px,transparent_11px_24px),repeating-linear-gradient(-38deg,#e3ebd9_0_12px,#fff_12px_16px,#e7e2d9_16px_27px)]",
  },
  {
    value: "osm",
    label: "OpenStreetMap",
    swatch:
      "bg-[repeating-linear-gradient(-38deg,transparent_0_9px,#f7fabf_9px_12px,transparent_12px_22px),repeating-linear-gradient(40deg,#f2efe9_0_10px,#e8a7a3_10px_13px,#cdebb0_13px_25px)]",
  },
];

// Rows as in the other menus: a tint at once on hover, a radio by each layer.
const layerOptionButton = cx(
  "flex min-h-11 w-full items-center gap-2.5 rounded-lg px-1.5 py-1 text-left text-ui text-ink -outline-offset-2",
  "hover:bg-surface-muted focus-visible:bg-surface-muted aria-pressed:font-medium",
);
// A map layer's preview, or an overlay's icon in the same frame.
// (`cx` doesn't merge, so the background is the caller's: `bg-surface`
// under a swatch, `bg-surface-muted` behind an icon.)
const layerThumb =
  "flex h-8 w-10 shrink-0 items-center justify-center rounded-md border border-border";
// A part of an overlay: its icon unframed, its label under the overlay's.
const nestedThumb = "flex h-8 w-10 shrink-0 items-center justify-center text-muted";

// The outline's colour follows the base map: `.draw-shape` in project-map.css.
const drawStroke = { className: "draw-shape", interactive: false };
// Hit areas are larger than the dots, so points are easy to grab on touch.
const vertexIcon = L.divIcon({
  className: "draw-vertex",
  iconSize: [26, 26],
});
const midpointIcon = L.divIcon({
  className: "draw-midpoint",
  iconSize: [22, 22],
});
// Where the next point snaps to: a ring on a line, a square on a corner.
const snapIcon = L.divIcon({ className: "draw-snap", iconSize: [18, 18] });
const snapCornerIcon = L.divIcon({
  className: "draw-snap draw-snap-corner",
  iconSize: [18, 18],
});
// Snapping reaches this far from the pointer, and corners a little less.
const snapReach = { fine: 12, coarse: 22 };

/** A Leaflet view's corners in world coordinates (see osm-snap.ts). */
function worldView(bounds: L.LatLngBounds): [XY, XY] {
  return [
    toWorld([bounds.getNorth(), bounds.getWest()]),
    toWorld([bounds.getSouth(), bounds.getEast()]),
  ];
}

/**
 * OpenStreetMap candidates, for moderators: drawn beneath the projects, so
 * a project over one still takes the click.
 */
export type OsmLine = {
  candidate: OsmCandidate;
  title: string;
  /** New, already covered by a project, or hidden by a moderator. */
  state: "new" | "exists" | "dismissed";
  /** The covering project's title. */
  match?: string;
};
export type OsmLayer = {
  lines: OsmLine[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
};
/** A station on the transit layer, as a press on the map picks it. */
export type TransitStation = {
  kind: "station";
  /** The stop place departures are read for: a station's multimodal parent. */
  id: string;
  name: string;
  mode: TransitMode;
  point: Point;
};
/** A stretch of a transit corridor between two stations, as a press on a line picks it. */
export type TransitSection = {
  kind: "section";
  /** The corridor and its stations: another reads afresh. */
  id: string;
  /** The stations it runs between, as station features' `p` name them. */
  ends: [{ id: string; name: string }, { id: string; name: string }];
  /** Its lines, each with the hops it runs the stretch on, from the first station's side. */
  lines: SectionLine[];
  mode: TransitMode;
  /** Where it was pressed. */
  point: Point;
};
export type TransitPick = TransitStation | TransitSection;
/** A box over the map, in client pixels. */
export type TransitCover = { left: number; top: number; right: number; bottom: number };
/** The transit layer: Entur's trains, metros, trams and boats over the map. */
export type TransitLayer = {
  /** Lines by id, for vehicles' colours, once loaded. */
  lines: Map<string, TransitLine> | null;
  /** Whether its lines, stations and names show. */
  network: boolean;
  /** Whether its live vehicles show; hidden, they aren't followed at all. */
  vehicles: boolean;
  /** The speed view: each corridor one line, coloured by its speed limit. */
  speeds?: boolean;
  /** Every project, for the speed view's railways being built to name theirs. */
  projects?: ListProject[];
  /** Opens a project, as a railway being built that's its is pressed. */
  onProject?: (id: string) => void;
  /** The pick open: a station, or a stretch of line. */
  selectedId: string | null;
  /** Stations marked as picked: the station, or the stretch's ends. */
  picked?: string[];
  onSelect: (pick: TransitPick | null) => void;
  /**
   * The part of the window that what shows the picked station covers, in
   * client pixels, where it lies over the map (a sheet, a panel over its
   * left edge): the map moves the station clear of it.
   */
  cover?: () => TransitCover | null;
  /** Lines to bring out, the others fading back. */
  highlight?: string[] | null;
  /** Lines brought out while nothing else brings any out: a picked stretch's. */
  kept?: string[] | null;
};

/** A switchable layer in the layer menu, such as the OSM mode. */
export type MapOverlay = {
  label: string;
  icon: ReactNode;
  on: boolean;
  onToggle: () => void;
  /** Only changes how the map is read, such as the legend: no dot on the button. */
  quiet?: boolean;
  /** A part of the overlay above it, listed only while that's on: set in under it. */
  nested?: boolean;
};
/**
 * What the map's colours and lines mean: a status each, its line as the map
 * draws it (proposed dotted, the rest solid); then the
 * kinds of line, and the forms a project takes, drawn in a neutral grey.
 */
function MapLegend({
  offset,
  uncertain,
  speeds,
  tone,
}: {
  offset?: { top?: number | string; left?: number | string };
  /** Tidsreise: projects whose status that year can't be told are faint. */
  uncertain?: boolean;
  /** The transit layer's speed view: its colours, slow to fast. */
  speeds?: boolean;
  tone: BaseTone;
}) {
  // A sample of a line as the map draws it (see `projectStyle`): a road a
  // double line, a railway a band with dashes down its middle, in the
  // legend's own surface as the map draws them in its tone.
  const sample = (color: string, kind?: "road" | "rail", faint = false, dashes?: string) => (
    <svg
      width="26"
      height="10"
      viewBox="0 0 26 10"
      aria-hidden="true"
      className={cx("shrink-0", faint && "opacity-35")}
      style={{ color }}
    >
      <line
        x1={kind || dashes ? 2 : 3}
        y1="5"
        x2={kind || dashes ? 24 : 23}
        y2="5"
        stroke="currentColor"
        strokeWidth={kind === "road" ? 8 : kind === "rail" ? 5 : 3.5}
        strokeLinecap={kind || dashes ? "butt" : "round"}
        strokeDasharray={dashes}
      />
      {kind && (
        <line
          x1="2"
          y1="5"
          x2="24"
          y2="5"
          stroke="var(--color-surface)"
          strokeWidth={kind === "road" ? 3.5 : 2}
          strokeDasharray={kind === "rail" ? railDashes.replace(",", "") : undefined}
          strokeDashoffset={kind === "rail" ? -2 : undefined}
        />
      )}
    </svg>
  );
  // Samples of a project's form, in a neutral grey (the status is above).
  const neutral = "var(--color-muted)";
  const form = (shape: ReactNode) => (
    <svg width="26" height="16" viewBox="0 0 26 16" aria-hidden="true" className="shrink-0">
      {shape}
    </svg>
  );
  const forms: [label: string, shape: ReactNode][] = [
    [
      "Punkt",
      <circle key="dot" cx="13" cy="8" r="5" fill={neutral} stroke="var(--map-halo)" strokeWidth="2" />,
    ],
    [
      "Område",
      <rect
        key="area"
        x="3"
        y="3"
        width="20"
        height="10"
        rx="1.5"
        fill={neutral}
        fillOpacity="0.2"
        stroke={neutral}
        strokeWidth="1.25"
      />,
    ],
    [
      "Gruppe",
      <g key="group">
        <circle
          cx="13"
          cy="8"
          r="7.25"
          fill="var(--color-surface)"
          stroke="var(--color-border)"
          strokeWidth="1"
        />
        <text
          x="13"
          y="8.5"
          textAnchor="middle"
          dominantBaseline="middle"
          fill="var(--color-ink)"
          className="text-[8px] font-semibold tabular-nums"
        >
          3
        </text>
      </g>,
    ],
    [
      "Byutviklingsområde",
      <g key="district">
        <rect x="5" y="5" width="16" height="6" fill="none" stroke={neutral} strokeWidth="4" strokeOpacity="0.2" />
        <rect x="3" y="3" width="20" height="10" rx="1.5" fill="none" stroke={neutral} strokeWidth="1.25" />
      </g>,
    ],
  ];
  const row = "flex items-center gap-2";
  return (
    <div
      // In the map's top-left corner, as far in as the controls are from
      // the right; clear of the corner tab or a panel over the map.
      className={cx(
        "absolute top-4.5 left-4.5 z-600 flex flex-col rounded-xl border border-border bg-surface text-xs leading-4 text-ink-soft shadow-popover",
        "max-lg:top-3.75 max-lg:left-3.75 max-sm:top-[calc(12px+env(safe-area-inset-top))] max-sm:left-3",
      )}
      style={
        offset && {
          marginTop: offset.top,
          marginLeft: offset.left,
        }
      }
      role="group"
      aria-label="Tegnforklaring"
      data-map-legend=""
    >
      <span className="flex flex-col gap-1.5 px-3 py-2.5">
        {statusOrder.map((status) => (
          <span key={status} className={row}>
            {sample(
              statuses[status].color,
              undefined,
              false,
              status === "proposed" ? proposedDashes.replace(",", "") : undefined,
            )}
            {statuses[status].label}
          </span>
        ))}
        {uncertain && (
          <span className={row} data-legend-uncertain="">
            {sample(statuses.planned.color, undefined, true)}
            Usikker status
          </span>
        )}
      </span>
      <span className="flex flex-col gap-1.5 border-t border-border px-3 py-2.5">
        <span className={row}>
          {sample(neutral, "road")}
          Vei
        </span>
        <span className={row}>
          {sample(neutral, "rail")}
          Bane
        </span>
      </span>
      <span className="flex flex-col gap-1.5 border-t border-border px-3 py-2.5" data-legend-forms="">
        {forms.map(([label, shape]) => (
          <span key={label} className={row}>
            {form(shape)}
            {label}
          </span>
        ))}
      </span>
      {speeds && <SpeedKey tone={tone} />}
    </div>
  );
}
/** The speed view's key, slow to fast as the map blends its colours, and the grey of a limit not known. */
const speedKeyRange: [number, number] = [20, 220];
const speedKeyTicks = [40, 80, 120, 160, 200];
function SpeedKey({ tone }: { tone: BaseTone }) {
  const [low, high] = speedKeyRange;
  const at = (kmh: number) => ((kmh - low) / (high - low)) * 100;
  const gradient = `linear-gradient(to right, ${speedScale[tone]
    .filter(([kmh]) => kmh <= high)
    .map(([kmh, color]) => `${color} ${at(kmh)}%`)
    .join(", ")})`;
  return (
    <span className="flex flex-col gap-1.5 border-t border-border px-3 py-2.5" data-legend-speeds="">
      <span>Fartsgrense, km/t</span>
      <span className="flex flex-col gap-1">
        <span className="h-1.5 w-36 rounded-full" style={{ background: gradient }} aria-hidden="true" />
        <span className="relative h-3 w-36 text-2xs text-muted tabular-nums" aria-hidden="true">
          {speedKeyTicks.map((kmh) => (
            <span key={kmh} className="absolute top-0 -translate-x-1/2" style={{ left: `${at(kmh)}%` }}>
              {kmh}
            </span>
          ))}
        </span>
        <span className="sr-only">Fra blått for sakte til rødt for over 200 km/t</span>
      </span>
      <span className="flex items-center gap-2">
        <svg width="26" height="10" viewBox="0 0 26 10" aria-hidden="true" className="shrink-0">
          <line x1="3" y1="5" x2="23" y2="5" stroke={speedUnknown[tone]} strokeWidth="2.5" strokeLinecap="round" />
        </svg>
        Ikke registrert
      </span>
      <span className="flex items-center gap-2">
        <svg width="26" height="10" viewBox="0 0 26 10" aria-hidden="true" className="shrink-0">
          <line x1="2" y1="5" x2="24" y2="5" stroke="var(--color-muted)" strokeWidth="2.5" strokeDasharray="5.5 3.25" />
        </svg>
        Under bygging
      </span>
    </span>
  );
}

const osmLineWeight = (selected: boolean) => (selected ? 6 : 3.5);
// Proposed lines dotted: round dots spaced evenly at every zoom.
const osmDots = "0.1 7";

function osmTooltip({ candidate, title, match }: OsmLine, draw: boolean) {
  const tooltip = document.createElement("div");
  const heading = document.createElement("strong");
  heading.className = "block text-ui font-semibold";
  heading.textContent = title;
  const meta = document.createElement("span");
  meta.className = "mt-0.5 block text-xs text-muted";
  meta.textContent = [
    osmStatusLabels[candidate.status],
    osmModeLabels[candidate.mode],
    candidate.ref && formatRef(candidate.ref),
    formatLength(candidate.length),
  ]
    .filter(Boolean)
    .join(" · ");
  tooltip.append(heading, meta);
  if (match) {
    const exists = document.createElement("span");
    exists.className = "mt-0.5 block text-xs text-muted";
    exists.textContent = `Finnes: ${match}`;
    tooltip.append(exists);
  }
  if (draw) {
    const use = document.createElement("span");
    use.className = "mt-0.5 block text-xs text-muted";
    use.textContent = "Klikk for å bruke som trasé";
    tooltip.append(use);
  }
  return tooltip;
}

/** Moves the explorer map from outside, e.g. to frame an opened project. */
export type MapApi = {
  /**
   * Frames the points; `bottom` keeps room for a sheet over the map, `left`
   * for a panel over its left edge, `top` for a card over its top.
   */
  fit: (
    points: Point[],
    options?: {
      bottom?: number;
      left?: number;
      top?: number;
      maxZoom?: number;
    },
  ) => void;
  /**
   * Centers the points in the part of the map a sheet leaves open, at the
   * current zoom; zoomed far out, it zooms in to frame them.
   */
  center: (points: Point[], options?: { bottom?: number; maxZoom?: number }) => void;
  /**
   * Shows the view; with `area`, the middle of that area is centered above
   * a sheet that may have changed height since, at the view's zoom.
   * `bottom` is the height the sheet comes to rest at, if not its current.
   */
  show: (view: MapView, area?: ViewBounds, bottom?: number) => void;
  showNorway: () => void;
  /**
   * The view down to `inset` pixels above the map's bottom edge, and right
   * of `left` pixels from the window's left edge, where the map lies under it.
   */
  boundsAbove: (inset: number, left?: number) => ViewBounds;
  /**
   * The map follows its container on its own, keeping the geography on
   * screen in place; `syncSize` does so at once. While the container is
   * resized by hand, views are reported once it ends.
   */
  beginResize: () => void;
  syncSize: () => void;
  endResize: () => void;
  /**
   * Draws the project like the selected one, e.g. while its list card is
   * hovered. Outside React, so hovering re-renders nothing.
   */
  highlight: (id: string | null) => void;
};
/** A right click on the map: the point under it at the map's zoom, and where on screen. */
export type PointPick = "one" | "range" | "toggle";

export type MapContextMenuAt = { point: Point; zoom: number; x: number; y: number };

/** A view the map has settled on, and the area it covers. */
export type MapViewChange = MapView & { bounds: ViewBounds };
// Vector maps from OpenFreeMap: free, without keys or limits, and drawn
// by the browser, so labels and lines are sharp at any pixel density and at
// half zoom steps. The overview is OpenFreeMap's Dark, a quiet base for the
// projects, recoloured in light mode (see lightOverview); Liberty is a
// street map, light in both.
// OpenStreetMap's own map is raster, but it draws what the vector styles
// leave out, such as lines under construction, so it's the default when
// drawing a project.
const osmAttribution =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>';
const osmStyle: maplibregl.StyleSpecification = {
  version: 8,
  sources: {
    osm: {
      type: "raster",
      tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
      tileSize: 256,
      maxzoom: 19,
      attribution: osmAttribution,
    },
  },
  layers: [{ id: "osm", type: "raster", source: "osm" }],
  // For the transit layer's names; set from the start so turning it on
  // changes the style in place.
  glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
};
const mapStyles: Record<MapLayer, string | maplibregl.StyleSpecification> = {
  standard: "https://tiles.openfreemap.org/styles/dark",
  streets: "https://tiles.openfreemap.org/styles/liberty",
  osm: osmStyle,
};
type BaseTone = "light" | "dark";
/**
 * The overview's light tone: Dark's layers in Positron-like greys, each
 * keeping its place in Dark's order of lighter and darker. Land is pale,
 * streets white, water a grey blue; main roads are in road-style.ts.
 */
const background = "#f2f2ef";
const casing = "#d3d3ce";
const lightOverview: Record<string, Record<string, unknown>> = {
  background: { "background-color": background },
  water: { "fill-color": "#c9d1d4" },
  waterway: { "line-color": "#c9d1d4" },
  landcover_ice_shelf: { "fill-color": "#fafafa" },
  landcover_glacier: { "fill-color": "#fafafa" },
  landuse_residential: { "fill-color": "#e6e6e2" },
  landuse_park: { "fill-color": "#e3e7de" },
  water_name: { "text-color": "#7b8a90", "text-halo-color": "rgba(255,255,255,0.7)" },
  building: { "fill-color": "#e4e4e0", "fill-outline-color": "#d9d9d4" },
  "aeroway-taxiway": { "line-color": "#fafafa" },
  "aeroway-runway-casing": { "line-color": casing },
  "aeroway-area": { "fill-color": "#fafafa" },
  "aeroway-runway": { "line-color": "#fafafa" },
  road_area_pier: { "fill-color": background },
  road_pier: { "line-color": background },
  highway_path: { "line-color": "#d6d6d1" },
  highway_minor: { "line-color": "#ffffff" },
  railway_transit: { "line-color": casing },
  railway_transit_dashline: { "line-color": background },
  railway_minor: { "line-color": casing },
  railway_minor_dashline: { "line-color": background },
  railway: { "line-color": casing },
  railway_dashline: { "line-color": background },
  highway_name_other: { "text-color": "#8a8a87", "text-halo-color": "#ffffff" },
  boundary_state: { "line-color": "hsl(0,0%,80%)" },
  "boundary_country_z0-4": { "line-color": "hsl(0,0%,76%)" },
  "boundary_country_z5-": { "line-color": "hsl(0,0%,76%)" },
};
/**
 * The overview's place names, in tiers a reader finds a city by: cities and
 * towns in bold and in their own case, larger as the map nears them;
 * villages in the same case but regular and quieter; the parts of a city (Grünerløkka, Majorstuen) in spaced capitals, a step
 * quieter. Inked to stand out from the roads, on a halo of the land.
 */
type LabelTier = "city" | "town" | "village" | "part" | "region";
const labelTiers: Record<string, LabelTier> = {
  place_city_large: "city",
  place_city: "city",
  place_town: "town",
  place_village: "village",
  place_suburb: "part",
  place_other: "part",
  place_state: "region",
  place_country_other: "region",
  place_country_minor: "region",
  place_country_major: "region",
};
const zoomed = (...stops: number[]): maplibregl.ExpressionSpecification => [
  "interpolate",
  ["linear"],
  ["zoom"],
  ...stops,
];
const labelInk: Record<BaseTone, Record<LabelTier, string>> = {
  light: { city: "#262624", town: "#3d3d3a", village: "#666662", part: "#5c5c58", region: "#8a8a86" },
  dark: { city: "#e6e6e2", town: "#c4c4c0", village: "#8e8e8a", part: "#9a9a96", region: "#76767a" },
};
const labelHalo: Record<BaseTone, string> = {
  light: "rgba(242,242,239,0.92)",
  dark: "rgba(18,18,18,0.9)",
};
/** The city and town labels' own filters, for leaving named cities out. */
const cityLabelFilters = new Map<string, maplibregl.FilterSpecification>();
function placeLabel(layer: maplibregl.LayerSpecification, tone: BaseTone) {
  const tier = labelTiers[layer.id];
  if (!tier || layer.type !== "symbol") return layer;
  if ((tier === "city" || tier === "town") && layer.filter)
    cityLabelFilters.set(layer.id, layer.filter);
  const large = layer.id === "place_city_large";
  const layout: Record<string, unknown> = {
    city: {
      "text-font": ["Noto Sans Bold"],
      "text-transform": "none",
      "text-size": large ? zoomed(4, 13, 8, 16, 12, 20) : zoomed(6, 12, 10, 15, 13, 17),
    },
    town: {
      "text-font": ["Noto Sans Bold"],
      "text-transform": "none",
      "text-size": zoomed(8, 11.5, 12, 14),
    },
    village: {
      "text-font": ["Noto Sans Regular"],
      "text-transform": "none",
      "text-size": zoomed(10, 11, 14, 13),
    },
    part: {
      "text-font": ["Noto Sans Bold"],
      "text-letter-spacing": 0.08,
      "text-size": zoomed(11, 10.5, 15, 13),
    },
    region: { "text-letter-spacing": 0.12 },
  }[tier];
  // Where a project's dot or group stands on the place, its name steps
  // aside to whichever side is clear (see projectMarks).
  const aside = tier === "region" ? undefined : tier === "part" ? [1, 0.9] : [1.9, 1.4];
  const anchors = aside && {
    "text-variable-anchor-offset": [
      "center", [0, 0],
      "left", [aside[0], 0],
      "right", [-aside[0], 0],
      "top", [0, aside[1]],
      "bottom", [0, -aside[1]],
    ],
  };
  const next = { ...layer.layout, ...layout, ...anchors };
  // A variable anchor stands in for the fixed one and its offset.
  if (anchors) {
    delete next["text-anchor"];
    delete next["text-offset"];
  }
  return {
    ...layer,
    layout: next,
    paint: {
      ...layer.paint,
      "text-color": labelInk[tone][tier],
      "text-halo-color": labelHalo[tone],
      "text-halo-width": tier === "city" ? 2 : 1.5,
      "text-halo-blur": 0.5,
    },
  } as maplibregl.LayerSpecification;
}
/** Dark's road names were too dark to read against its roads. */
const darkOverview: Record<string, Record<string, unknown>> = {
  highway_name_other: { "text-color": "rgb(112,112,112)" },
};
/**
 * A place's Norwegian name, else its name in Latin letters: abroad, a name
 * in its own script would fetch that script's glyphs (Cyrillic, Arabic,
 * Devanagari…), most of a phone's first load of fonts.
 */
const norwegianName: maplibregl.ExpressionSpecification = [
  "coalesce",
  ["get", "name:no"],
  ["get", "name:latin"],
  ["get", "name"],
];
/**
 * Images the dark style names but OpenFreeMap's sprite lacks. They never
 * drew, so the wood fill and town dots using them go, rather than warn.
 */
const missingImage = (value: unknown) =>
  /"(wood-pattern|circle-11)"/.test(JSON.stringify(value ?? ""));
/**
 * Norwegian place names, not the English ones the styles prefer. On the
 * overview map place names are inked in tiers (see placeLabel) and the other
 * labels step back behind the projects.
 */
function localize(
  style: maplibregl.StyleSpecification,
  standard: boolean,
  tone: BaseTone,
): maplibregl.StyleSpecification {
  const palette = !standard ? {} : tone === "light" ? lightOverview : darkOverview;
  const layers = standard
    ? [...withRoadSignsOrdered(style.layers), projectMarksLayer]
    : style.layers;
  return {
    ...style,
    sources: standard
      ? { ...style.sources, ...roadSignSources, [projectMarks]: noMarks }
      : style.sources,
    layers: layers.flatMap((layer): maplibregl.LayerSpecification[] => {
      if (layer.type === "fill" && missingImage(layer.paint?.["fill-pattern"])) return [];
      const colours = palette[layer.id];
      if (standard) layer = placeLabel(layer, tone);
      if (colours)
        layer = {
          ...layer,
          paint: { ...layer.paint, ...colours },
        } as maplibregl.LayerSpecification;
      if (standard) layer = withRoads(layer, tone);
      if (layer.type !== "symbol" || (standard && isRoadSigns(layer))) return [layer];
      const named = JSON.stringify(layer.layout?.["text-field"] ?? "").includes("name");
      // Keys are only set when changed: MapLibre rejects an undefined `paint`.
      const next = { ...layer };
      if (named) next.layout = { ...layer.layout, "text-field": norwegianName };
      if (missingImage(layer.layout?.["icon-image"])) {
        next.layout = { ...next.layout };
        delete next.layout["icon-image"];
      }
      // The other labels step back behind the projects; place names don't.
      if (standard && !labelTiers[layer.id])
        next.paint = { ...layer.paint, "text-opacity": 0.8, "icon-opacity": 0.8 };
      return [next];
    }),
  };
}
/**
 * Where the projects' dots and groups stand, as invisible marks on the base
 * map. The projects are drawn over it by Leaflet, where its labels can't see
 * them; these take their room in its placement, so a city's name moves to a
 * clear side of the group sitting on it, or gives way, rather than lying
 * hidden underneath. Last in the style, they're placed before any label.
 */
const projectMarks = "project-marks";
type ProjectMarks = GeoJSON.FeatureCollection<GeoJSON.Point, { size: number }> & {
  /** The cities named on groups, whose own labels the base map leaves out. */
  cities?: string[];
};
const noMarks: maplibregl.GeoJSONSourceSpecification = {
  type: "geojson",
  data: { type: "FeatureCollection", features: [] },
};
/** The mark's image, a clear square this many pixels wide. */
const markImageSize = 10;
const projectMarksLayer: maplibregl.LayerSpecification = {
  id: projectMarks,
  type: "symbol",
  source: projectMarks,
  layout: {
    "icon-image": projectMarks,
    "icon-size": ["/", ["get", "size"], markImageSize],
    "icon-allow-overlap": true,
    "icon-padding": 2,
  },
  paint: { "icon-opacity": 0 },
};
function addMarkImage(gl: maplibregl.Map) {
  const side = markImageSize;
  gl.addImage(projectMarks, { width: side, height: side, data: new Uint8Array(side * side * 4) });
}
const mapAttribution =
  '<a href="https://openfreemap.org" target="_blank" rel="noreferrer">OpenFreeMap</a> &copy; <a href="https://www.openmaptiles.org/" target="_blank" rel="noreferrer">OpenMapTiles</a> &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>';
const enturCredit =
  'Rutedata <a href="https://entur.no" target="_blank" rel="noreferrer">Entur</a>';
// The parts of the MapLibre bridge that follow the map's size.
type GlLayerInternals = {
  _resize: () => void;
  _transitionEnd: () => void;
  _resizeContainer: () => void;
  _update: () => void;
  _throttledUpdate: () => void;
  _zoomStart: (event: L.LeafletEvent) => void;
  _zooming?: boolean;
  _container: HTMLElement;
};
/**
 * Playwright runs set NEXT_PUBLIC_BASEMAP=off: drawing vector tiles with
 * software WebGL is slow there and loads them over the network. A spec that
 * needs the base map opts in with `localStorage["planfri:basemap"] = "on"`.
 */
/**
 * MapLibre and its Leaflet bridge, loaded once the map is up: the projects
 * draw without waiting on the base map's code, as they never waited on its
 * tiles.
 */
let basemapCode: Promise<typeof import("@maplibre/maplibre-gl-leaflet")> | null = null;
const loadBasemap = () => (basemapCode ??= import("@maplibre/maplibre-gl-leaflet"));
/** Resolves once the next frame has been painted. */
const afterPaint = () =>
  new Promise<void>((resolve) =>
    requestAnimationFrame(() => setTimeout(resolve)),
  );
function basemapEnabled() {
  if (process.env.NEXT_PUBLIC_BASEMAP !== "off") return true;
  try {
    return localStorage.getItem("planfri:basemap") === "on";
  } catch {
    return false;
  }
}
/**
 * The overview's style and the tile index it names, asked for as this module
 * first runs: MapLibre only asks once its own code is in and the map is up,
 * and then finds both in the browser's cache instead of waiting on two round
 * trips in a row before the first tile.
 */
function warmBasemap() {
  const style = mapStyles.standard;
  if (typeof style !== "string") return;
  const get = (url: string) => fetch(url).then((response) => response.json());
  get(style)
    .then((spec: maplibregl.StyleSpecification) => {
      for (const source of Object.values(spec.sources))
        if ("url" in source && source.url) void get(source.url).catch(() => {});
    })
    .catch(() => {});
}
if (typeof window !== "undefined" && basemapEnabled()) warmBasemap();
// Stable defaults, so drawing maps don't rebuild their layers on each render.
/** The layers drawn for one project. */
type DrawnProject = {
  project: ListProject;
  shape: L.Polygon | L.Polyline;
  /** Alignments only: a casing under the line, and a wider band to hit. */
  casing?: L.Polyline;
  /** Roads and railways: the core or the dashes inside the band. */
  stripes?: L.Polyline;
  /** Districts only: the soft band inside the boundary. */
  band?: L.Polygon;
  /** Districts only: the whole area inside the boundary, invisible, to hit. */
  reach?: L.Polygon;
  /** Lines and districts: an invisible, wider band to hit. */
  hit?: L.Polyline | L.Polygon;
  dot: L.CircleMarker;
  /** An alignment's extent, which decides whether it can join a group. */
  bounds?: L.LatLngBounds;
  /** Where it groups, in zoom-0 pixels: distances at zoom z shrink by 2^z. */
  anchor: L.Point;
};

const noProjects: ListProject[] = [];
const noPoints: Point[] = [];
const noSelect = () => {};
const noOverlays: MapOverlay[] = [];
const noIds: string[] = [];
const noIndices: readonly number[] = [];
/** The open project, or one drawn selected with it. */
const isSelected = (
  selected: { current: string | null },
  group: { current: Set<string> },
  id: string,
) => id === selected.current || group.current.has(id);
/** Lower to higher: what's being built lies over what's planned, then built, then proposed. */
const statusStack: Record<Status, number> = {
  proposed: 0,
  completed: 1,
  planned: 2,
  construction: 3,
};
const isProposal = ({ project }: DrawnProject) => project.status === "proposed";
/**
 * Drawing order, lowest first: proposals beneath everything decided on, so a
 * proposed alignment lies under a planned area; then areas beneath
 * alignments (dots have a pane over both), and within each, by status.
 */
const byStack = (a: DrawnProject, b: DrawnProject) =>
  Number(!isProposal(a)) - Number(!isProposal(b)) ||
  Number(a.project.geometryType === "line") - Number(b.project.geometryType === "line") ||
  statusStack[a.project.status] - statusStack[b.project.status];
/** A project's layers to the top of their panes, in drawing order. */
const raise = ({ casing, band, shape, stripes, reach, hit }: DrawnProject) => {
  for (const layer of [casing, band, shape, stripes, reach, hit]) layer?.bringToFront();
};

type Props = {
  projects?: ListProject[];
  /** Drawing maps open on this place's preset view. */
  city?: string;
  /**
   * Explorer: where to open; otherwise the last view here, or all of Norway.
   * Drawing maps: where to open in place of the place's preset view.
   */
  initialView?: MapView | null;
  onViewChange?: (view: MapViewChange) => void;
  onReady?: (api: MapApi) => void;
  /** The user starts panning or zooming the map by hand: a drag, a pinch or a double tap. */
  onGestureStart?: () => void;
  /**
   * The user moves the map by hand in any way: a drag, a pinch, the wheel,
   * a double tap, the keyboard or the zoom buttons.
   */
  onUserMove?: () => void;
  /**
   * Pixels along the bottom that a sheet covers, such as the mobile drawer.
   * Reported bounds leave them out, and framing keeps clear of them.
   */
  bottomInset?: () => number;
  /**
   * Pixels along the left that something lying over the map covers, such
   * as the desktop sidebar. Framing keeps clear of them.
   */
  leftInset?: () => number;
  /** Something else sits above the drawer for now: the credits fold away. */
  foldCredits?: boolean;
  selectedId?: string | null;
  /**
   * Drawn selected along with the open project, standing out as it does:
   * an open programme's sections.
   */
  selectedGroup?: string[];
  onSelect?: (id: string | null) => void;
  draw?: boolean;
  /** Small inline map: no layer menu. */
  compact?: boolean;
  /** A preview framed on its projects; the explorer's view is left alone. */
  frame?: boolean;
  /** A preview framed on these points (a place, say) instead of its projects. */
  framePoints?: Point[];
  points?: Point[];
  geometryType?: "area" | "line";
  /**
   * Every drawing edit: added, moved, inserted or removed points, with the
   * points picked after it (the new end, while drawing on).
   */
  onPointsChange?: (points: Point[], picked?: number[]) => void;
  /**
   * The point drawing goes on from, or null when not drawing (an empty
   * drawing is always drawn). On a route, its first point grows it
   * backwards; any other, forwards. On an area, new points follow it.
   */
  extendFrom?: number | null;
  /** The drawing's selected points, by index. */
  pickedPoints?: readonly number[];
  /**
   * A point clicked: alone, with Shift (it and those between it and the
   * last one picked) or with Ctrl or ⌘ (in or out of the selection). Null
   * for a click on the map with points picked and nothing to draw on from,
   * which clears them.
   */
  onPointPick?: (index: number | null, how: PointPick) => void;
  /**
   * Points snap to OpenStreetMap's lines and outlines, and a point placed
   * further along a line follows it there; Alt held draws freely.
   */
  snap?: boolean;
  /** Whether what snapping needs for the view is there yet. */
  onSnapStatus?: (status: SnapStatus) => void;
  /**
   * Where the zoom and layer controls go instead of over the map, such as a
   * slot on the mobile drawer so they move with it. `null` holds them back
   * until that slot exists.
   */
  controlsContainer?: HTMLElement | null;
  /** Moderators' OpenStreetMap mode; on a drawing map, a click picks a line
   * to be the drawing. */
  osm?: OsmLayer;
  /** The transit layer, while it's on. */
  transit?: TransitLayer;
  /** A right click on the map: the point under it, and where on screen. */
  onContextMenu?: (at: MapContextMenuAt) => void;
  /** Switchable layers in the layer menu; the button shows when one is on. */
  overlays?: MapOverlay[];
  /**
   * The map's modes (Tidsreise, Kollektivtransport …), each a switch in
   * Visninger, beside Kartlag; its button shows when one is on.
   */
  modes?: MapOverlay[];
  /** What the statuses' colours and lines mean, in the top-left corner. */
  legend?: boolean;
  /** No zoom or layer buttons: a map only looked at (the front page's). */
  hideControls?: boolean;
  /** How far the legend steps in, past what lies over the map's corner. */
  legendOffset?: { top?: number | string; left?: number | string };
  /** Tidsreise is on: the legend explains faint, uncertain projects. */
  legendUncertain?: boolean;
  /** The transit layer's speed view is on: the legend gives its colours. */
  legendSpeeds?: boolean;
};
export default function ProjectMap({
  projects = noProjects,
  city,
  initialView = null,
  onViewChange,
  onReady,
  onGestureStart,
  onUserMove,
  bottomInset,
  leftInset,
  foldCredits = false,
  selectedId = null,
  selectedGroup = noIds,
  onSelect = noSelect,
  draw = false,
  compact = false,
  frame = false,
  framePoints,
  points = noPoints,
  geometryType = "area",
  onPointsChange,
  extendFrom = null,
  pickedPoints = noIndices,
  onPointPick,
  snap = false,
  onSnapStatus,
  controlsContainer,
  osm,
  transit,
  overlays = noOverlays,
  modes = noOverlays,
  hideControls = false,
  legend = false,
  legendOffset,
  legendUncertain = false,
  legendSpeeds = false,
  onContextMenu,
}: Props) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  // Each project's layers, in drawing order, kept while the project is
  // unchanged so filtering touches only the projects that come and go.
  const drawnRef = useRef(new Map<string, DrawnProject>());
  const drawProjectsRef = useRef<(projects: ListProject[]) => void>(() => {});
  // Regroups projects, e.g. so the selected one leaves its group.
  const clusterRef = useRef(() => {});
  // The group each grouped project is drawn in, as of the last grouping.
  const groupOfRef = useRef(new Map<string, L.Marker>());
  // Restyles projects for the current selection and highlight.
  const styleRef = useRef<(...ids: (string | null)[]) => void>(() => {});
  const projectsRef = useRef(projects);
  // Editing an existing shape opens framed on it.
  const initialPoints = useRef(points);
  // The shape as drawn now: once it has points, a new place leaves the view.
  const drawnPoints = useRef(points);
  useEffect(() => {
    drawnPoints.current = points;
  });
  const framedOnce = useRef(false);
  // A preview frames these once, as it opens.
  const framed = useRef(framePoints);
  // As `frame`, which an effect below shadows.
  const preview = frame;
  const startView = useRef(initialView);
  const selectedRef = useRef(selectedId);
  const groupRef = useRef(new Set(selectedGroup));
  const highlightedRef = useRef<string | null>(null);
  /** The alignment under the pointer on the map, drawn as its card's hover draws it. */
  const pointedRef = useRef<string | null>(null);
  const handlers = useRef<{
    onSelect: (id: string | null) => void;
      onViewChange?: (view: MapViewChange) => void;
    onReady?: (api: MapApi) => void;
    onGestureStart?: () => void;
    onUserMove?: () => void;
    bottomInset?: () => number;
    leftInset?: () => number;
    onContextMenu?: (at: MapContextMenuAt) => void;
    draw: boolean;
    commit: (next: Point[], picked?: number[]) => void;
    pick?: (index: number | null, how: PointPick) => void;
    picked: readonly number[];
  }>({ onSelect, onViewChange, onReady, draw, commit: () => {}, picked: [] });
  const vertexMarkers = useRef<L.Marker[]>([]);
  const resizing = useRef(false);
  // Set while the map catches up with its container's new size and place.
  const syncing = useRef(false);
  const syncRef = useRef(() => {});
  // Starts or ends a resize by hand (see `reach`).
  const holdRef = useRef((on: boolean) => {
    resizing.current = on;
  });
  // Resizes, places and draws the base map at once.
  const refreshBase = useRef<() => boolean>(() => false);
  // The base map, and the style it was last given.
  const glRef = useRef<maplibregl.Map | null>(null);
  // The projects' dots and groups as last placed, for the base map's labels
  // to keep clear of (see projectMarks).
  const marksRef = useRef<ProjectMarks>({ type: "FeatureCollection", features: [], cities: [] });
  const pushMarks = useRef(() => {});
  // The style the base map was last given, and in which tone.
  const glStyle = useRef<{
    style: string | maplibregl.StyleSpecification;
    tone: BaseTone;
    transit: boolean;
    network: boolean;
    speeds: boolean;
  } | null>(null);
  // Drawing maps and previews have no transit layer.
  const transitOn = Boolean(transit) && !draw && !compact && !frame;
  const transitNetwork = transit?.network ?? true;
  const transitVehicles = transit?.vehicles ?? true;
  const transitSpeeds = transit?.speeds ?? false;
  // Its code, once it's first turned on.
  const [kit, setKit] = useState<TransitKit | null>(null);
  const kitRef = useRef<TransitKit | null>(null);
  useEffect(() => {
    kitRef.current = kit;
    if (!transitOn || kit) return;
    let live = true;
    loadTransitKit()
      .then((loaded) => {
        if (live) setKit(loaded);
      })
      .catch(() => {
        /* Retried the next time the layer is turned on. */
        transitCode = null;
      });
    return () => {
      live = false;
    };
  }, [transitOn, kit]);
  const attributionRef = useRef<L.Control.Attribution | null>(null);
  const transitSelect = useRef(transit?.onSelect);
  const transitCover = useRef(transit?.cover);
  // A station or stretch just picked, to keep clear of what shows it.
  const transitPicked = useRef<Point | null>(null);
  const transitSelected = useRef(transit?.selectedId ?? null);
  const transitStations = useRef(transit?.picked ?? []);
  // Lines brought out, by who asks, the first that asks winning: the
  // panel, an open vehicle's card, a picked stretch.
  const transitHighlight = useRef<string[] | null>(transit?.highlight ?? null);
  const transitVehicle = useRef<string | null>(null);
  // The station under the pointer.
  const transitHovered = useRef<string | null>(null);
  const transitKept = useRef<string[] | null>(transit?.kept ?? null);
  const transitLinesRef = useRef(transit?.lines ?? null);
  const transitNetworkRef = useRef(transit?.network ?? true);
  const transitProjectsRef = useRef(transit?.projects ?? null);
  const transitOnProject = useRef(transit?.onProject);
  const vehicleOpen = useRef(false);
  // Sets the marks on the map as they stand now; a no-op until it can.
  const transitRemark = useRef(() => {});
  const transitMarks = (): TransitMarks => ({
    picked: transitStations.current,
    hovered: transitHovered.current,
    highlight:
      transitHighlight.current ??
      (transitVehicle.current ? [transitVehicle.current] : null) ??
      transitKept.current,
  });
  const osmSelect = useRef(osm?.onSelect);
  const osmSelected = useRef(osm?.selectedId ?? null);
  // Restyles one candidate for the current selection.
  const osmStyle = useRef<(id: string | null) => void>(() => {});
  const [ready, setReady] = useState(false);
  // The base map's code starts downloading as the map first commits, before
  // Leaflet and the projects are set up, rather than once they are.
  useLayoutEffect(() => {
    if (basemapEnabled()) void loadBasemap();
  }, []);
  // Whether a base map was made before; see below.
  const basemapShown = useRef(false);
  // Counts base maps made, so the style follows each one.
  const [glCount, setGlCount] = useState(0);
  // Which of the controls' menus is open: Kartlag, or Visninger (the modes).
  const [openMenu, setOpenMenu] = useState<"layers" | "modes" | null>(null);
  const layersOpen = openMenu !== null;
  const setLayersOpen = useCallback((open: boolean) => setOpenMenu(open ? "layers" : null), []);
  const [layer, setLayer] = useState<MapLayer>(draw ? "osm" : "standard");
  const [mapMessage, setMapMessage] = useState("");
  // Whether the live vehicles of the area in view are still on their way.
  const [vehiclesLoading, setVehiclesLoading] = useState(false);
  // On a drawer the map's credits ride with the controls, folded behind a
  // button: a tap opens them, and moving the map folds them again.
  const docked = controlsContainer !== undefined;
  const [creditsOpen, setCreditsOpen] = useState(false);
  // Folded as something takes their place; they stay folded after.
  const [creditsFolded, setCreditsFolded] = useState(foldCredits);
  if (creditsFolded !== foldCredits) {
    setCreditsFolded(foldCredits);
    if (foldCredits) setCreditsOpen(false);
  }
  // Shapes outlined to stand out from the base map; see project-map.css.
  const darkBase = useTheme() === "dark" && layer === "standard";
  const baseTone: BaseTone = darkBase ? "dark" : "light";
  const baseStyle = mapStyles[layer];
  const layerMenu = useRef<HTMLDivElement>(null);
  const layerButton = useRef<HTMLButtonElement>(null);
  const modeButton = useRef<HTMLButtonElement>(null);
  // Phones choose a layer from a sheet; the sheet minds its own focus.
  const mobile = useMediaQuery(mobileQuery);
  // Desktop: a dropdown as the others are (see dropdown.tsx). A clear layer
  // takes the pointer from all but the menu and its button, and a press on
  // it only closes the menu.
  const {
    shield: layerShield,
    show: showLayerShield,
    hide: hideLayerShield,
  } = useDropdownShield(openMenu === "modes" ? modeButton : layerButton, () => setLayersOpen(false));
  useLayoutEffect(() => {
    const popup = layerMenu.current;
    if (!layersOpen || mobile || !popup) return;
    // The layer first, so the menu lands over it in the top layer.
    showLayerShield();
    popup.showPopover();
    // Above the controls, their right edges lined up.
    const place = () => {
      const button = layerButton.current?.parentElement?.getBoundingClientRect();
      if (!button) return;
      popup.style.right = `${Math.round(window.innerWidth - button.right)}px`;
      popup.style.bottom = `${Math.round(window.innerHeight - button.top + 8)}px`;
    };
    place();
    popup
      .querySelector<HTMLButtonElement>('[aria-pressed="true"], [role="switch"]')
      ?.focus({ preventScroll: true });
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      if (popup.matches(":popover-open")) popup.hidePopover();
      hideLayerShield();
    };
  }, [layersOpen, openMenu, mobile, showLayerShield, hideLayerShield]);
  useEffect(() => {
    if (!layersOpen || mobile) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        (openMenu === "modes" ? modeButton : layerButton).current?.focus();
        setLayersOpen(false);
      }
    };
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, [layersOpen, mobile, openMenu, setLayersOpen]);
  useEffect(() => {
    handlers.current = {
      onSelect,
      onViewChange,
      onReady,
      onGestureStart,
      onUserMove,
      bottomInset,
      leftInset,
      onContextMenu,
      draw,
      commit(next, picked) {
        onPointsChange?.(next, picked);
      },
      pick: onPointPick,
      picked: pickedPoints,
    };
  }, [
    onSelect,
    onViewChange,
    onReady,
    onGestureStart,
    onUserMove,
    bottomInset,
    leftInset,
    onContextMenu,
    draw,
    onPointsChange,
    onPointPick,
    pickedPoints,
  ]);
  useEffect(() => {
    if (!container.current) return;
    const map = L.map(container.current, {
      zoomControl: false,
      attributionControl: false,
      // Explorer: half steps, so all of Norway fits snugly above the mobile
      // drawer as well as beside the desktop list.
      minZoom: draw ? 4 : 3,
      zoomSnap: draw ? 1 : 0.5,
      maxZoom: 19,
      doubleClickZoom: !draw,
      // The container is watched instead (below), which also sees panels.
      trackResize: false,
    }).setView(cities.Oslo.center, 13);
    attributionRef.current = L.control
      .attribution({ position: "bottomright", prefix: false })
      .addTo(map);
    // Previews are too small for a scale bar; it would cover place labels.
    if (!frame)
      L.control
        .scale({ imperial: false, position: "bottomleft", maxWidth: 80 })
        .addTo(map);
    mapRef.current = map;
    map.on("click", () => {
      if (!handlers.current.draw) handlers.current.onSelect(null);
    });
    map.on("dragstart", () => {
      setCreditsOpen(false);
      handlers.current.onUserMove?.();
      handlers.current.onGestureStart?.();
    });
    // While the map is dragged its shapes take no pointer (see
    // project-map.css): hit testing every path on each move held up the
    // frames of a pan. The pointer rides the same spot of the map, so the
    // shape it was over stays lit, as if still under it, until the pointer
    // moves after the drag. Its tooltip goes away for the pan, and comes back
    // as the pointer moves over a shape again.
    const draggedOver = container.current;
    const targets = (map as unknown as { _targets: Record<number, L.Layer> })
      ._targets;
    let held: { element: Element; layer?: L.Layer } | null = null;
    const quiet = (event: MouseEvent) => {
      if (draggedOver.hasAttribute("data-dragging")) event.stopPropagation();
    };
    const release = () => {
      document.removeEventListener("mousemove", release, true);
      const shape = held;
      held = null;
      if (!shape) return;
      shape.element.classList.remove("is-hovered");
      // Moved off it while the shapes took no pointer.
      if (!shape.element.matches(":hover")) shape.layer?.fire("mouseout");
    };
    // Touch has no hover, and a touch keeps the target it started on.
    const pointer = window.matchMedia("(hover: hover) and (pointer: fine)");
    map.on("dragstart", () => {
      release();
      map.eachLayer((layer) => {
        layer.closeTooltip();
      });
      if (!pointer.matches) return;
      const element = draggedOver.querySelector(
        ".leaflet-overlay-pane path.leaflet-interactive:hover",
      );
      if (element) {
        held = { element, layer: targets[L.Util.stamp(element)] };
        element.classList.add("is-hovered");
      }
      draggedOver.setAttribute("data-dragging", "");
    });
    map.on("dragend", () => {
      if (!draggedOver.hasAttribute("data-dragging")) return;
      draggedOver.removeAttribute("data-dragging");
      if (held) document.addEventListener("mousemove", release, true);
    });
    draggedOver.addEventListener("mouseover", quiet, true);
    draggedOver.addEventListener("mouseout", quiet, true);
    // Leaflet opens a shape's tooltip at its middle when the shape takes
    // focus. That's for the keyboard: a press focuses the shape too, and its
    // tooltip would jump from the pointer to the middle and back.
    const pressFocus = (event: FocusEvent) => {
      if (
        event.target !== draggedOver &&
        document.documentElement.hasAttribute("data-pointer")
      )
        event.stopPropagation();
    };
    draggedOver.addEventListener("focus", pressFocus, true);
    // The container grows and shrinks as panels beside it open, close and
    // resize. The geography on screen stays where it is: the edge that moves
    // uncovers or covers map, it doesn't drag it along. Run before paint, so
    // there's no frame where the map has jumped.
    const element = container.current;
    let edge = element.getBoundingClientRect();
    const pane = map.getPane("mapPane")!;
    const fit = () => {
      const rect = element.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const offset = L.point(rect.left - edge.left, rect.top - edge.top);
      const resized =
        rect.width !== edge.width || rect.height !== edge.height;
      edge = rect;
      if (!resized && !offset.x && !offset.y) return;
      syncing.current = true;
      // Keeps the top-left corner's geography; the offset covers the rest.
      map.invalidateSize({ pan: false });
      if (offset.x || offset.y)
        L.DomUtil.setPosition(
          pane,
          L.DomUtil.getPosition(pane).subtract(offset),
        );
      syncing.current = false;
      refreshBase.current();
      // Panning without a view reset, so tiles stay instead of reloading.
      map.fire("move").fire("moveend");
    };
    // While the panel beside is dragged, the container reaches under it to
    // the window's left edge, so it keeps its size and place: the map isn't
    // resized or redrawn on every frame, the panel only covers more or less
    // of it. Left again once the drag ends.
    const reach = () => {
      const left = element.parentElement!.getBoundingClientRect().left;
      element.style.left = `${-left}px`;
      element.style.width = `calc(100% + ${left}px)`;
    };
    syncRef.current = () => {
      if (resizing.current) reach();
      else fit();
    };
    // Views are reported once the drag ends.
    holdRef.current = (on) => {
      resizing.current = true;
      if (on) reach();
      else {
        element.style.left = "";
        element.style.width = "";
      }
      fit();
      resizing.current = on;
    };
    const sync = () => syncRef.current();
    const resize = new ResizeObserver(sync);
    resize.observe(element);
    // The container can also move without resizing.
    window.addEventListener("resize", sync);
    // Browsers with swipe navigation anywhere on the page (Arc Search) take
    // a sideways drag as back or forward unless the page cancels its first
    // move. Leaflet only cancels moves past its click tolerance, so every
    // move on the map is cancelled here. Touchstart isn't, so taps still click.
    const claimTouch = (event: TouchEvent) => {
      if (event.cancelable && map.dragging.enabled()) event.preventDefault();
    };
    element.addEventListener("touchmove", claimTouch, { passive: false });
    // Shapes are drawn and clipped to the view plus a margin, and Leaflet
    // only redraws them once the map settles, so a long pan cut lines off at
    // the old edge. Redraw while panning, but only on the frames where the
    // view has left the drawn area, not on every one.
    const renderers = new Set<PanRenderer>();
    map.on("layeradd", ({ layer }) => {
      if (layer instanceof L.Renderer) renderers.add(layer as PanRenderer);
    });
    map.on("layerremove", ({ layer }) => {
      renderers.delete(layer as PanRenderer);
    });
    map.on("move", () => {
      if (!renderers.size) return;
      const size = map.getSize();
      const view = L.bounds(
        map.containerPointToLayerPoint([0, 0]),
        map.containerPointToLayerPoint(size),
      );
      const zoom = map.getZoom();
      for (const renderer of renderers) {
        // Zooming scales the drawing instead; shapes are reprojected after.
        if (renderer._zoom !== zoom || !renderer._bounds) continue;
        if (!renderer._bounds.contains(view)) renderer._update();
      }
    });
    // Moves by hand other than a drag; the map's own framing moves it too,
    // so its events can't tell them apart.
    const userMove = () => {
      setCreditsOpen(false);
      handlers.current.onUserMove?.();
    };
    const gesture = () => {
      userMove();
      handlers.current.onGestureStart?.();
    };
    const pinch = (event: TouchEvent) => {
      if (event.touches.length > 1) gesture();
    };
    const keyMove = (event: KeyboardEvent) => {
      if (/^(Arrow\w+|\+|-|=)$/.test(event.key)) userMove();
    };
    element.addEventListener("wheel", userMove, { passive: true });
    element.addEventListener("touchstart", pinch, { passive: true });
    element.addEventListener("dblclick", gesture);
    element.addEventListener("keydown", keyMove);
    setReady(true);
    return () => {
      resize.disconnect();
      window.removeEventListener("resize", sync);
      element.removeEventListener("touchmove", claimTouch);
      element.removeEventListener("wheel", userMove);
      element.removeEventListener("touchstart", pinch);
      element.removeEventListener("dblclick", gesture);
      element.removeEventListener("keydown", keyMove);
      draggedOver.removeEventListener("mouseover", quiet, true);
      draggedOver.removeEventListener("mouseout", quiet, true);
      draggedOver.removeEventListener("focus", pressFocus, true);
      document.removeEventListener("mousemove", release, true);
      syncRef.current = () => {};
      holdRef.current = () => {};
      mapRef.current = null;
      map.stop();
      map.remove();
    };
  }, [draw, frame]);
  useEffect(() => {
    if (!ready || !mapRef.current) return;
    // Whether the base map has drawn everything for the view; for tests.
    const root = mapRef.current.getContainer().parentElement;
    const idle = (value: boolean) =>
      root?.setAttribute("data-basemap", value ? "idle" : "loading");
    if (!basemapEnabled()) {
      idle(true);
      return;
    }
    const map = mapRef.current;
    let removed = false;
    let remove = () => {};
    idle(false);
    // The first base map waits for a paint, so the projects show without
    // waiting on MapLibre setting up; a later one, for another layer,
    // replaces the last at once.
    const code = basemapShown.current
      ? loadBasemap()
      : loadBasemap().then((loaded) => afterPaint().then(() => loaded));
    basemapShown.current = true;
    void code.then(({ maplibreGL }) => {
      if (removed) return;
      // Drawn with a margin around the view, so panning shows map, not blank.
      const margin = 0.15;
      // The style follows below, so a theme change restyles this map in place.
      const base = maplibreGL({
        attributionControl: { customAttribution: mapAttribution },
        padding: margin,
        // Labels show at once. Fading them in redrew the whole base map on
        // every frame for 300 ms after each tile came in, which made panning
        // into new tiles stutter in Firefox.
        fadeDuration: 0,
        // A 3x phone's canvas at full density is 5 MP to fill each frame;
        // at 2x the map looks the same and costs less than half.
        pixelRatio: Math.min(window.devicePixelRatio || 1, 2),
      } as L.LeafletMaplibreGLOptions) as L.MaplibreGL & GlLayerInternals;
      // The bridge follows a resize a frame later and lets MapLibre redraw
      // after another: for a frame or two the base map sat in the wrong place
      // or blank, a flicker whenever a panel resized the map. Instead its
      // canvas is resized, placed and drawn at once, before the next paint.
      const transitionEnd = base._transitionEnd;
      const refresh = () => {
        const glMap = base.getMaplibreMap();
        if (!glMap || base._zooming) return false;
        base._resizeContainer();
        base._update();
        glMap.resize();
        glMap.redraw();
        return true;
      };
      base._resize = function () {
        // The container sync places and draws it once it's done.
        if (syncing.current) return;
        if (!refresh()) transitionEnd.call(base);
      };
      refreshBase.current = refresh;
      // Panning, the canvas drawn with its margin slides along with the map,
      // as tiles do, instead of MapLibre redrawing all of it every 32 ms:
      // that redraw was most of each frame's work. It's drawn afresh once
      // the view comes within half the margin of its edge, before a zoom,
      // and once the map settles.
      const fresh = () => {
        const at = L.DomUtil.getPosition(base._container);
        const view = map.containerPointToLayerPoint([0, 0]);
        const size = map.getSize();
        const near = size.multiplyBy(margin / 2);
        const drawn = base.getSize();
        const glZoom = base.getMaplibreMap()?.getZoom();
        return (
          glZoom !== undefined &&
          Math.abs(glZoom + 1 - map.getZoom()) < 1e-6 &&
          view.x - at.x >= near.x &&
          view.y - at.y >= near.y &&
          at.x + drawn.x - view.x - size.x >= near.x &&
          at.y + drawn.y - view.y - size.y >= near.y
        );
      };
      const current = () => {
        const at = L.DomUtil.getPosition(base._container);
        const view = map
          .containerPointToLayerPoint([0, 0])
          .subtract(map.getSize().multiplyBy(margin));
        return (
          at.x === Math.round(view.x) &&
          at.y === Math.round(view.y) &&
          base.getMaplibreMap()?.getZoom() === map.getZoom() - 1
        );
      };
      // The bridge moves the canvas at once but leaves MapLibre to redraw it
      // on its next frame. Moved from within a frame, as a fast pan's glide
      // is and ends, that redraw came a frame late: for a frame the old
      // picture sat shifted by however far the view had come, a jump and
      // back. It's drawn here at once, with the move.
      const place = () => {
        base._update();
        if (!base._zooming) base.getMaplibreMap()?.redraw();
      };
      base._throttledUpdate = L.Util.throttle(
        () => {
          if (base._zooming || !fresh()) place();
        },
        32,
        base,
      );
      const zoomStart = base._zoomStart;
      base._zoomStart = function (event) {
        // Zooming scales the canvas from where the view is now.
        if (!base._zooming && !current()) place();
        zoomStart.call(base, event);
      };
      // A zoom's end has drawn the view already; the bridge's second jump
      // there, a frame later, drew it all again.
      base._transitionEnd = function () {
        if (!base._zooming && current()) return;
        transitionEnd.call(base);
      };
      const settleBase = () => {
        if (!base._zooming && !current()) place();
      };
      map.on("moveend", settleBase);
      base.addTo(map);
      let failures = 0;
      const gl = base.getMaplibreMap();
      glRef.current = gl;
      glStyle.current = null;
      // Once its style is in, it's drawn for the map's size as laid out by
      // then: a map opened as a panel slides in (the editor's) could
      // otherwise sit blank until first moved.
      gl.once("load", () => {
        if (removed) return;
        map.invalidateSize({ pan: false });
        refresh();
      });
      gl.on("styleimagemissing", ({ id }: { id: string }) => {
        if (id === projectMarks) addMarkImage(gl);
        else if (!kitRef.current?.addTransitImage(gl, id)) addRoadSign(gl, id);
      });
      // A style set afresh starts without marks.
      let marksPushed: ProjectMarks | null = null;
      const push = () => {
        const source = gl.getSource<maplibregl.GeoJSONSource>(projectMarks);
        if (!source || marksPushed === marksRef.current) return;
        marksPushed = marksRef.current;
        const { cities = [], ...marks } = marksPushed;
        source.setData(marks);
        // Refiltering lays the labels' tiles out again: only when it changes.
        const names = [...cities].sort();
        for (const [id, filter] of cityLabelFilters) {
          if (!gl.getLayer(id)) continue;
          const next: maplibregl.FilterSpecification = names.length
            ? ["all", filter as maplibregl.ExpressionSpecification, ["!", ["in", norwegianName, ["literal", names]]]]
            : filter;
          if (JSON.stringify(gl.getFilter(id)) !== JSON.stringify(next)) gl.setFilter(id, next);
        }
      };
      pushMarks.current = push;
      gl.on("styledata", () => {
        marksPushed = null;
        push();
      });
      gl.on("error", () => {
        if (++failures > 4)
          setMapMessage("Kartet kunne ikke lastes. Prøv et annet kartlag.");
      });
      gl.on("dataloading", () => idle(false));
      // Whether the transit layer's network is in; for tests.
      gl.on("sourcedata", (event: maplibregl.MapSourceDataEvent) => {
        if (event.sourceId === "transit" && event.isSourceLoaded)
          root?.setAttribute("data-transit-network", "loaded");
      });
      gl.on("movestart", () => idle(false));
      gl.on("idle", () => idle(true));
      // Only after failures, so loading tiles doesn't touch React state.
      gl.on("data", () => {
        if (!failures) return;
        failures = 0;
        setMapMessage("");
      });
      const stopSigns = placeRoadSigns(gl);
      setGlCount((count) => count + 1);
      remove = () => {
        stopSigns();
        pushMarks.current = () => {};
        refreshBase.current = () => false;
        glRef.current = null;
        map.off("moveend", settleBase);
        base.remove();
      };
    });
    return () => {
      removed = true;
      remove();
    };
  }, [ready, layer]);
  // With projects on the map, the network steps back behind them: the
  // style starts so, then follows (`setTransitQuiet`).
  const quietTransit = projects.length > 0;
  const transitQuiet = useRef(quietTransit);
  // The overview's two tones share their tiles, so switching between them
  // only repaints: the map changes colour with the page, without reloading.
  useEffect(() => {
    const gl = glRef.current;
    const last = glStyle.current;
    if (
      !ready ||
      !gl ||
      (last?.style === baseStyle &&
        last.tone === baseTone &&
        last.transit === transitOn &&
        last.network === transitNetwork &&
        last.speeds === transitSpeeds)
    )
      return;
    // The layer's style comes with its code.
    if (transitOn && !kit) return;
    const standard = layer === "standard";
    const root = gl.getContainer().closest("[data-project-map]");
    if (!transitOn) root?.removeAttribute("data-transit-network");
    // Not drawn until the new style is; `idle` says when (for tests).
    root?.setAttribute("data-basemap", "loading");
    gl.setStyle(baseStyle, {
      diff: last !== null,
      transformStyle: (_, next) => {
        const local = localize(next, standard, baseTone);
        return transitOn && kit
          ? kit.withTransit(local, baseTone, transitNetwork, transitQuiet.current, transitSpeeds)
          : local;
      },
    });
    glStyle.current = {
      style: baseStyle,
      tone: baseTone,
      transit: transitOn,
      network: transitNetwork,
      speeds: transitSpeeds,
    };
  }, [ready, layer, baseStyle, baseTone, glCount, transitOn, transitNetwork, transitSpeeds, kit]);
  // In the speed view, vehicles ride its one line a corridor rather than
  // their strands, and the railways being built are read, to name their
  // projects.
  useEffect(() => {
    if (!kit) return;
    kit.collapseVehicleStrands(transitOn && transitSpeeds);
    if (transitOn && transitSpeeds)
      kit.loadConstruction().catch(() => {
        /* Unnamed: they still draw. */
      });
  }, [kit, transitOn, transitSpeeds]);
  useEffect(() => {
    transitQuiet.current = quietTransit;
    const gl = glRef.current;
    if (ready && gl && transitOn && kit) kit.setTransitQuiet(gl, quietTransit);
  }, [ready, transitOn, glCount, kit, quietTransit]);
  // Marks on the map (the picked station, lines brought out), as feature
  // state: it repaints without re-reading the network. A network read
  // afresh, as the base map's style is rebuilt, starts unmarked.
  const vehicles = useRef<ReturnType<TransitKit["showVehicles"]> | null>(null);
  useEffect(() => {
    const gl = glRef.current;
    if (!ready || !gl || !transitOn || !kit) return;
    let marker: ReturnType<TransitKit["transitMarker"]> | null = null;
    let cancelled = false;
    const remark = () => {
      const marks = transitMarks();
      marker?.apply(marks);
      vehicles.current?.fade(marks.highlight);
    };
    transitRemark.current = remark;
    kit
      .loadNetworkIndex()
      .then((index) => {
        if (cancelled) return;
        marker = kit.transitMarker(gl, index);
        remark();
        // Read ahead, so a press on a line opens its stretch at once.
        kit.loadSections().catch(() => {
          /* Read again at the press. */
        });
      })
      .catch(() => {
        /* Unmarked: the layer still draws. */
      });
    const fresh = (event: maplibregl.MapSourceDataEvent) => {
      if (!kit.transitSources.includes(event.sourceId) || event.sourceDataType !== "metadata") return;
      marker?.reset();
      remark();
    };
    // A style rebuilt in place (the page's tone) keeps the network and its
    // marks, but not the paint that fades it.
    const restyle = () => {
      marker?.restyle();
      kit.setTransitQuiet(gl, transitQuiet.current);
    };
    gl.on("sourcedata", fresh);
    gl.on("styledata", restyle);
    return () => {
      cancelled = true;
      gl.off("sourcedata", fresh);
      gl.off("styledata", restyle);
      transitRemark.current = () => {};
    };
  }, [ready, transitOn, glCount, kit]);
  // The transit layer under the pointer: a station hovered is marked, and
  // a press picks it; hovering a line names its lines, and a press picks
  // its stretch between the stations either side; the pointer shows what
  // can be pressed. It's all drawn by the base map, so it's found there.
  // Vehicles, drawn over it, come first.
  useEffect(() => {
    transitSelect.current = transit?.onSelect;
    transitCover.current = transit?.cover;
    transitLinesRef.current = transit?.lines ?? null;
    transitNetworkRef.current = transit?.network ?? true;
    transitProjectsRef.current = transit?.projects ?? null;
    transitOnProject.current = transit?.onProject;
  });
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !transitOn || !kit) return;
    const {
      constructionTooltip,
      linesTooltip,
      speedTooltip,
      stationTooltip,
      transitLabelLayer,
      transitStationLayer,
    } = kit;
    // The project each railway being built is, matched once per list of projects.
    let matched: { projects: ListProject[]; lines: Map<number, string> } | null = null;
    const projectOf = (line: number | null) => {
      const projects = transitProjectsRef.current;
      const construction = kit.constructionRead();
      if (line == null || !projects || !construction) return null;
      if (matched?.projects !== projects)
        matched = { projects, lines: kit.matchConstruction(construction.features, projects) };
      const id = matched.lines.get(line);
      return (id && projects.find((project) => project.id === id)) || null;
    };
    const element = map.getContainer();
    const coarse = window.matchMedia("(pointer: coarse)").matches;
    const corridorLayers = [...kit.transitSpeedLayers(), ...kit.transitCorridorLayers()];
    const around = (latlng: L.LatLng, reach: number) => {
      const gl = glRef.current;
      if (!gl) return null;
      const at = gl.project([latlng.lng, latlng.lat]);
      return {
        gl,
        at,
        box: [
          [at.x - reach, at.y - reach],
          [at.x + reach, at.y + reach],
        ] as [[number, number], [number, number]],
      };
    };
    const pick = (latlng: L.LatLng): TransitStation | null => {
      // Hidden lines take their stations with them, drawn yet or not.
      if (!transitNetworkRef.current) return null;
      const near = around(latlng, coarse ? 18 : 10);
      if (!near?.gl.getLayer(transitStationLayer)) return null;
      const { gl, at, box } = near;
      const found = gl.queryRenderedFeatures(box, { layers: [transitStationLayer, transitLabelLayer] });
      let best: (typeof found)[number] | null = null;
      let nearest = Infinity;
      for (const feature of found) {
        if (feature.geometry.type !== "Point") continue;
        const [lng, lat] = feature.geometry.coordinates;
        const spot = gl.project([lng, lat]);
        const away = Math.hypot(spot.x - at.x, spot.y - at.y);
        if (away < nearest) {
          nearest = away;
          best = feature;
        }
      }
      if (!best || best.geometry.type !== "Point") return null;
      const [lng, lat] = best.geometry.coordinates;
      const properties = best.properties as { p: string; name: string; m: TransitMode };
      return { kind: "station", id: properties.p, name: properties.name, mode: properties.m, point: [lat, lng] };
    };
    // The corridor under the pointer and every line on it, strand by
    // strand: a bundle is named whole, whichever of its strands the
    // pointer is on.
    const corridorAt = (latlng: L.LatLng) => {
      if (!transitNetworkRef.current) return null;
      const near = around(latlng, coarse ? 10 : 4);
      if (!near) return null;
      const layers = corridorLayers.filter((id) => near.gl.getLayer(id));
      if (!layers.length) return null;
      for (const feature of near.gl.queryRenderedFeatures(near.box, { layers })) {
        const properties = feature.properties ?? {};
        // The speed view's line: its limit, the corridor's lines unnamed;
        // or a railway being built, and the project it is.
        if (typeof properties.v === "number")
          return {
            lines: [],
            speed: properties.v,
            h: typeof properties.h === "number" ? properties.h : null,
            mode: properties.m as TransitMode,
            building:
              typeof properties.c === "number"
                ? { name: typeof properties.n === "string" ? properties.n : undefined, project: projectOf(properties.c) }
                : null,
          };
        const ids = Array.from({ length: Number(properties.n) || 0 }, (_, slot) =>
          String(properties[`l${slot}`] ?? "").split("|").filter(Boolean),
        ).flat();
        if (ids.length)
          return {
            lines: [...new Set(ids)],
            speed: null,
            building: null,
            h: typeof properties.h === "number" ? properties.h : null,
            mode: properties.m as TransitMode,
          };
      }
      return null;
    };
    // Whether the map shows the station's name near it.
    const named = (station: TransitStation) => {
      const gl = glRef.current;
      if (!gl?.getLayer(transitLabelLayer)) return false;
      const at = gl.project([station.point[1], station.point[0]]);
      return gl
        .queryRenderedFeatures(
          [
            [at.x - 160, at.y - 60],
            [at.x + 160, at.y + 60],
          ],
          { layers: [transitLabelLayer] },
        )
        .some((feature) => feature.properties?.p === station.id);
    };
    // What a tooltip names: the lines of a corridor, or a station the map
    // leaves unnamed. None shows while the map moves.
    type Named = {
      key: string;
      at: L.LatLng;
      content: (() => HTMLElement) | null;
      lines: string[] | null;
      station?: string;
      /** Shown as a project's name is (a speed limit), rather than as lines are. */
      plain?: boolean;
    };
    const linesAt = (ids: string[], at: L.LatLng): Named => ({
      key: `lines:${ids.join()}`,
      at,
      content: () => linesTooltip(ids, transitLinesRef.current),
      lines: ids,
    });
    let hovered: Named | null = null;
    let moving = false;
    const linesTip = L.tooltip({ className: "transit-tip", direction: "top", offset: [0, -12], opacity: 1 });
    const plainTip = L.tooltip({ className: "project-tooltip", direction: "top", offset: [0, -10], opacity: 1 });
    let tip = linesTip;
    let tipFor = "";
    const settle = () => {
      const shown = moving ? null : hovered;
      if (shown?.content) {
        const next = shown.plain ? plainTip : linesTip;
        if (next !== tip) {
          tip.remove();
          tip = next;
          tipFor = "";
        }
        if (shown.key !== tipFor) tip.setContent(shown.content());
        tipFor = shown.key;
        tip.setLatLng(shown.at);
        if (!map.hasLayer(tip)) tip.addTo(map);
      } else {
        tipFor = "";
        tip.remove();
      }
      const station = hovered?.station ?? null;
      if (station !== transitHovered.current) {
        transitHovered.current = station;
        transitRemark.current();
      }
    };
    const hoverOn = (next: Named | null) => {
      if (next?.key === hovered?.key && next && hovered) {
        // The same lines: the tooltip follows the pointer along them.
        hovered = next;
        if (!moving) tip.setLatLng(next.at);
        return;
      }
      hovered = next;
      settle();
    };
    // Projects and an open vehicle's card lie over the layer: what's under
    // them is theirs.
    const over = (target: EventTarget | null) =>
      Boolean(
        (target as Element | null)?.closest?.(
          ".leaflet-overlay-pane .leaflet-interactive, .leaflet-marker-pane .leaflet-interactive, .transit-vehicle-card-icon",
        ),
      );
    // Presses, counted: a stretch picked once its sections are in is
    // dropped if another press came first.
    let presses = 0;
    const click = (event: L.LeafletMouseEvent) => {
      const press = ++presses;
      if (over(event.originalEvent?.target ?? null)) {
        vehicles.current?.close();
        return;
      }
      // Vehicles, drawn over the lines and stations, come first.
      if (vehicles.current?.press(event.containerPoint)) return;
      const station = pick(event.latlng);
      transitPicked.current = station?.point ?? null;
      if (station) {
        transitSelect.current?.(station);
        return;
      }
      const corridor = corridorAt(event.latlng);
      // A railway being built opens its project.
      const project = corridor?.building?.project;
      if (project && transitOnProject.current) {
        transitOnProject.current(project.id);
        return;
      }
      if (corridor?.h != null) {
        const { h, mode } = corridor;
        const at: Point = [event.latlng.lat, event.latlng.lng];
        void kit
          .loadSections()
          .then((sections) => {
            if (press !== presses) return;
            const section = kit.sectionAt(sections, h, mode, at);
            if (!section) return;
            transitPicked.current = section.point;
            transitSelect.current?.(section);
          })
          .catch(() => {
            /* The line just isn't picked. */
          });
        return;
      }
      if (transitSelected.current) transitSelect.current?.(null);
    };
    let frame = 0;
    let pointer: L.LatLng | null = null;
    // Read off the map's element, as Leaflet keeps moves over a project
    // or vehicle to itself.
    const hover = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      pointer = over(event.target) ? null : map.mouseEventToLatLng(event);
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (!pointer || moving || element.hasAttribute("data-dragging")) {
          vehicles.current?.hover(null);
          element.classList.remove("is-over-transit", "is-over-vehicle");
          return hoverOn(null);
        }
        // A vehicle under the pointer takes it: the lines beneath go quiet.
        const onVehicle = Boolean(vehicles.current?.hover(map.latLngToContainerPoint(pointer)));
        element.classList.toggle("is-over-vehicle", onVehicle);
        if (onVehicle) {
          element.classList.remove("is-over-transit");
          return hoverOn(null);
        }
        const station = pick(pointer);
        const at = station && L.latLng(station.point[0], station.point[1]);
        // In the speed view, a station's limit too: on its line under the
        // pointer, or where the station sits on it.
        const corridor = station
          ? (corridorAt(pointer) ?? corridorAt(at!))
          : corridorAt(pointer);
        element.classList.toggle(
          "is-over-transit",
          Boolean(station || corridor?.h != null || corridor?.building?.project),
        );
        const tone = glStyle.current?.tone ?? "light";
        if (station && corridor?.speed != null) {
          const { speed } = corridor;
          const unnamed = !named(station);
          return hoverOn({
            key: `station:${station.id}:${speed}:${unnamed}`,
            // At the pointer, as along the line, not snapped to the station.
            at: pointer,
            // A station the map leaves unnamed is named over its limit.
            content: () => {
              if (!unnamed) return speedTooltip(speed, tone);
              const tooltip = stationTooltip(station);
              const limit = speedTooltip(speed, tone);
              limit.classList.add("mt-1.5");
              tooltip.append(limit);
              return tooltip;
            },
            lines: null,
            station: station.id,
            plain: true,
          });
        }
        if (station && at) {
          return hoverOn({
            key: `station:${station.id}`,
            at,
            // A station the map leaves unnamed is named in a tooltip.
            content: named(station) ? null : () => stationTooltip(station),
            lines: null,
            station: station.id,
          });
        }
        if (corridor?.building) {
          const { speed, building } = corridor;
          return hoverOn({
            key: `building:${speed}:${building.project?.id ?? building.name ?? ""}`,
            at: pointer,
            content: () => constructionTooltip(speed ?? 0, building.name, building.project, tone),
            lines: null,
            plain: true,
          });
        }
        if (corridor?.speed != null) {
          const { speed } = corridor;
          return hoverOn({
            key: `speed:${speed}`,
            at: pointer,
            content: () => speedTooltip(speed, tone),
            lines: null,
            plain: true,
          });
        }
        hoverOn(corridor ? linesAt(corridor.lines, pointer) : null);
      });
    };
    const leave = () => {
      // A check already waiting for the next frame would find the line
      // under the last place the pointer was, and bring it back.
      cancelAnimationFrame(frame);
      frame = 0;
      pointer = null;
      vehicles.current?.hover(null);
      element.classList.remove("is-over-transit", "is-over-vehicle");
      hoverOn(null);
    };
    // Tooltips go while the map pans or zooms.
    const moveStart = () => {
      moving = true;
      cancelAnimationFrame(frame);
      frame = 0;
      hovered = null;
      vehicles.current?.hover(null);
      settle();
    };
    const moveEnd = () => {
      moving = false;
      settle();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !vehicleOpen.current) return;
      vehicles.current?.close();
    };
    map.on("click", click);
    map.on("movestart", moveStart);
    map.on("moveend", moveEnd);
    window.addEventListener("keydown", escape);
    if (!coarse) {
      element.addEventListener("pointermove", hover, { passive: true });
      element.addEventListener("pointerleave", leave);
    }
    return () => {
      cancelAnimationFrame(frame);
      transitHovered.current = null;
      tip.remove();
      element.classList.remove("is-over-transit", "is-over-vehicle");
      map.off("click", click);
      map.off("movestart", moveStart);
      map.off("moveend", moveEnd);
      window.removeEventListener("keydown", escape);
      element.removeEventListener("pointermove", hover);
      element.removeEventListener("pointerleave", leave);
    };
  }, [ready, transitOn, kit]);
  // The picked station's halo, or the picked stretch's ends', outside React.
  const transitSelectedId = transit?.selectedId ?? null;
  const pickedKey = transit?.picked?.join() ?? "";
  useEffect(() => {
    transitStations.current = pickedKey ? pickedKey.split(",") : [];
    transitRemark.current();
  }, [pickedKey]);
  useEffect(() => {
    transitSelected.current = transitSelectedId;
    // A station or stretch picked under what shows it (a sheet, a panel
    // over the map's edge) moves out beside it, or above it where there's
    // no room beside (phones). Where it comes to rest is known at once, so it moves
    // as the panel comes in.
    const map = mapRef.current;
    const point = transitPicked.current;
    transitPicked.current = null;
    if (!map || !point || !transitSelectedId) return;
    const frame = requestAnimationFrame(() => {
      const box = transitCover.current?.();
      if (!box) return;
      const view = map.getContainer().getBoundingClientRect();
      const at = map.latLngToContainerPoint(point).add([view.left, view.top]);
      const margin = 32;
      if (
        at.x < box.left - margin ||
        at.x > box.right + margin ||
        at.y < box.top - margin ||
        at.y > box.bottom + margin
      )
        return;
      // Out past the side of it with the more room.
      const beside = box.right - box.left < view.width * 0.6;
      const x =
        box.left - view.left > view.right - box.right
          ? box.left - margin
          : box.right + margin;
      const y =
        box.top - view.top > view.bottom - box.bottom
          ? box.top - margin
          : box.bottom + margin;
      map.panBy(beside ? [at.x - x, 0] : [0, at.y - y], {
        animate: !reducedMotion(),
        duration: 0.35,
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [transitSelectedId]);
  // A line hovered or kept in the panel stands out, outside React, and a
  // picked stretch's lines while none is.
  const keptKey = transit?.kept?.join() ?? "";
  useEffect(() => {
    transitKept.current = keptKey ? keptKey.split(",") : null;
    transitRemark.current();
  }, [keptKey]);
  const highlightKey = transit?.highlight?.join() ?? "";
  useEffect(() => {
    transitHighlight.current = highlightKey ? highlightKey.split(",") : null;
    transitRemark.current();
  }, [highlightKey]);
  // Entur is credited while its data shows.
  useEffect(() => {
    const attribution = attributionRef.current;
    if (!ready || !attribution || !transitOn) return;
    attribution.addAttribution(enturCredit);
    return () => {
      attribution.removeAttribution(enturCredit);
    };
  }, [ready, transitOn]);
  // Live vehicles, once the lines that colour them are in, unless hidden.
  const transitLines = transit?.lines ?? null;
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !transitOn || !transitVehicles || !transitLines || !kit) return;
    const shown = kit.showVehicles(map, transitLines, {
      // An open vehicle brings its line out, if the layer draws it: a
      // bus's has nothing to show.
      onPick: (vehicle) => {
        vehicleOpen.current = Boolean(vehicle);
        transitVehicle.current = vehicle && transitLines.has(vehicle.line) ? vehicle.line : null;
        transitRemark.current();
      },
      onLoading: setVehiclesLoading,
    });
    vehicles.current = shown;
    transitRemark.current();
    return () => {
      shown.stop();
      setVehiclesLoading(false);
      vehicles.current = null;
      vehicleOpen.current = false;
      transitVehicle.current = null;
      transitRemark.current();
    };
  }, [ready, transitOn, transitVehicles, transitLines, kit]);
  useEffect(() => {
    projectsRef.current = projects;
  }, [projects]);
  // Right clicks, only while someone asks for them: listening keeps the
  // browser's own menu off the map, and changes how Leaflet reads touch.
  const contextMenu = onContextMenu !== undefined;
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !contextMenu) return;
    const open = ({ latlng, originalEvent }: L.LeafletMouseEvent) =>
      handlers.current.onContextMenu?.({
        point: [latlng.lat, latlng.lng],
        zoom: map.getZoom(),
        x: originalEvent.clientX,
        y: originalEvent.clientY,
      });
    // The menu opens as the right button goes down, like the dropdowns.
    // The context menu that follows, at once or only on release depending on
    // the system, is spent wherever it lands: on the menu's backdrop it would
    // close what just opened. The next press stops waiting for it.
    let spend: (() => void) | null = null;
    const press = (event: L.LeafletMouseEvent) => {
      if (event.originalEvent.button !== 2) return;
      spend?.();
      const swallow = (menu: MouseEvent) => {
        menu.preventDefault();
        menu.stopPropagation();
        spend?.();
      };
      const next = () => spend?.();
      window.addEventListener("contextmenu", swallow, true);
      // Registered after this press has passed the window.
      const wait = setTimeout(() => window.addEventListener("mousedown", next, true));
      spend = () => {
        clearTimeout(wait);
        window.removeEventListener("contextmenu", swallow, true);
        window.removeEventListener("mousedown", next, true);
        spend = null;
      };
      open(event);
    };
    // A context menu with no right press first, from the keyboard or a long
    // touch, still opens it.
    map.on("mousedown", press);
    map.on("contextmenu", open);
    return () => {
      spend?.();
      map.off("mousedown", press);
      map.off("contextmenu", open);
    };
  }, [ready, contextMenu]);
  // Drawing maps frame the shape being edited, or the place's preset view.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    // Previews frame their projects; the explorer's view is left alone.
    if (frame) {
      const shown =
        framed.current ?? projectsRef.current.flatMap((project) => project.geometry);
      if (shown.length)
        map.fitBounds(L.latLngBounds(shown), { padding: [32, 32], maxZoom: 15 });
      return;
    }
    if (!draw) return;
    // A place named after drawing has begun, say from the shape itself,
    // keeps the map on the shape.
    if (framedOnce.current && drawnPoints.current.length) return;
    framedOnce.current = true;
    const place = city ? cities[city] : undefined;
    // Opened on a spot, it starts there once; a new place moves on.
    const start = startView.current;
    startView.current = null;
    if (start && !initialPoints.current.length)
      map.setView(start.center, start.zoom);
    else if (initialPoints.current.length)
      map.fitBounds(L.latLngBounds(initialPoints.current), {
        padding: [40, 40],
        maxZoom: 17,
      });
    else if (place) map.setView(place.center, place.zoom);
    else {
      // Other places frame their extent.
      const extent = city ? placeExtent(city) : undefined;
      map.fitBounds(extent ? extentPoints(extent) : norwayBounds);
    }
  }, [city, ready, draw, frame]);
  // The explorer reports every view, which filters the list and fills the URL.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || draw) return;
    const ownMap = map;
    const inset = () => handlers.current.bottomInset?.() ?? 0;
    const leftInset = () => handlers.current.leftInset?.() ?? 0;
    const showNorway = (animate: boolean) =>
      map.fitBounds(norwayBounds, {
        paddingTopLeft: [16 + leftInset(), 16],
        paddingBottomRight: [16, 16 + inset()],
        animate,
      });
    // Previews keep their framing (above).
    const start = preview ? null : (startView.current ?? storedMapView());
    if (start) map.setView(start.center, start.zoom, { animate: false });
    else if (!preview) showNorway(false);
    const boundsAbove = (bottom: number, left = 0): ViewBounds => {
      // In development, Fast Refresh remakes the map, and the explorer asks
      // the controller it had of the first view before onReady (below)
      // hands over this one: that one measures the map there is now.
      const map = mapRef.current ?? ownMap;
      const size = map.getSize();
      const from = left
        ? Math.max(0, left - map.getContainer().getBoundingClientRect().left)
        : 0;
      // Measured from the map's exact center rather than Leaflet's pixel
      // grid, whose origin is rounded: a view rebuilt from these bounds
      // (show) lands where it was, not a fraction of a pixel off.
      const middle = map.project(map.getCenter());
      const at = (x: number, y: number) =>
        map.unproject(middle.add([x - size.x / 2, y - size.y / 2]));
      const bounds = L.latLngBounds(
        at(Math.min(from, size.x - 1), 0),
        at(size.x, Math.max(1, size.y - bottom)),
      );
      return {
        south: bounds.getSouth(),
        west: bounds.getWest(),
        north: bounds.getNorth(),
        east: bounds.getEast(),
        zoom: map.getZoom(),
      };
    };
    // Only once the map settles: nothing outside it follows a pan or zoom
    // frame by frame.
    const report = () => {
      if (resizing.current || syncing.current) return;
      const center = map.getCenter();
      const view: MapView = {
        center: [center.lat, center.lng],
        zoom: map.getZoom(),
      };
      // A preview (an embed, the front page's) isn't where one left the map.
      if (!preview) storeMapView(view);
      // What lies over the left edge (the desktop sidebar) is out of sight
      // too: the first view is reported before the explorer can measure it.
      const left = leftInset();
      handlers.current.onViewChange?.({
        ...view,
        bounds: boundsAbove(
          inset(),
          left && left + map.getContainer().getBoundingClientRect().left,
        ),
      });
    };
    report();
    map.on("moveend", report);
    const syncSize = () => syncRef.current();
    // Leaflet drops new views while a zoom animates, so they wait for its end.
    const settled = (move: () => void) => {
      map.off("zoomend", pending);
      pending = () => {
        map.off("zoomend", pending);
        move();
      };
      if ((map as unknown as { _animatingZoom?: boolean })._animatingZoom)
        map.on("zoomend", pending);
      else pending();
    };
    let pending = () => {};
    // Opening and closing a project fly this long, so the zoom feels snappy.
    const flight = 0.5;
    // A change of zoom flies: `setView` jumps instead when it changes by
    // more than four levels. At the same zoom it pans in step with a drawer
    // sliding (450ms, easing out).
    const moveTo = (target: L.LatLng, zoom: number) => {
      if (reducedMotion()) map.setView(target, zoom, { animate: false });
      else if (zoom !== map.getZoom()) fly(map, target, zoom, flight);
      else map.panTo(target, { duration: 0.45, easeLinearity: 0.2 });
    };
    let wantedHighlight = highlightedRef.current;
    let highlightFrame = 0;
    handlers.current.onReady?.({
      fit(
        points,
        { bottom = inset(), left = leftInset(), top = 0, maxZoom = 15 } = {},
      ) {
        if (!points.length) return;
        settled(() => {
          const bounds = L.latLngBounds(points);
          // A phone's map is small, and a sheet may cover half of it: the
          // margins only clear the search above and the controls beside.
          const narrow = window.matchMedia(mobileQuery).matches;
          const options = {
            paddingTopLeft: L.point((narrow ? 24 : 64) + left, (narrow ? 72 : 64) + top),
            paddingBottomRight: L.point(narrow ? 60 : 80, (narrow ? 24 : 64) + bottom),
            maxZoom,
          };
          if (reducedMotion())
            map.fitBounds(bounds, { ...options, animate: false });
          // fitBounds jumps instead when the zoom changes by more than four
          // levels or the place is over a screen away, so it flies there.
          else {
            const view = (map as Mover)._getBoundsCenterZoom(bounds, options);
            fly(map, view.center, view.zoom, flight);
          }
        });
      },
      center(points, { bottom = inset(), maxZoom = 14 } = {}) {
        if (!points.length) return;
        settled(() => {
          const left = leftInset();
          const bounds = L.latLngBounds(points);
          const padding = L.point(128 + left, 128 + bottom);
          const framing = Math.min(
            map.getBoundsZoom(bounds, false, padding),
            maxZoom,
          );
          const current = map.getZoom();
          // Far enough out that the project is a speck: frame it instead.
          const zoom = current < framing - 4 ? framing : current;
          const target = map.unproject(
            map
              .project(bounds.getSouthWest(), zoom)
              .add(map.project(bounds.getNorthEast(), zoom))
              .divideBy(2)
              .add([-left / 2, bottom / 2]),
            zoom,
          );
          moveTo(target, zoom);
        });
      },
      show(view, area, bottom = inset()) {
        settled(() => {
          // At the zoom it had, the middle of that area centered in the part
          // of the map the sheet now leaves open.
          const center = area
            ? map.unproject(
                map
                  .project([area.south, area.west], view.zoom)
                  .add(map.project([area.north, area.east], view.zoom))
                  .divideBy(2)
                  .add([0, bottom / 2]),
                view.zoom,
              )
            : view.center;
          moveTo(L.latLng(center), view.zoom);
        });
      },
      showNorway: () => settled(() => showNorway(!reducedMotion())),
      boundsAbove,
      beginResize() {
        holdRef.current(true);
      },
      syncSize,
      endResize() {
        holdRef.current(false);
        report();
      },
      // Sweeping down the list leaves one card and enters the next many
      // times a frame. Each restyle measures the tooltip and so forces a
      // layout, so only the last change in a frame is drawn, still before
      // that frame is painted.
      highlight(id) {
        wantedHighlight = id;
        highlightFrame ||= requestAnimationFrame(() => {
          highlightFrame = 0;
          const previous = highlightedRef.current;
          highlightedRef.current = wantedHighlight;
          if (previous !== wantedHighlight)
            styleRef.current(previous, wantedHighlight);
        });
      },
    });
    return () => {
      cancelAnimationFrame(highlightFrame);
      map.off("moveend", report);
      map.off("zoomend", pending);
    };
  }, [ready, draw, preview]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const group = L.layerGroup().addTo(map);
    const dots = L.layerGroup().addTo(map);
    const dotRenderer = dotSvg(map, () => glRef.current?.getCanvas());
    const districts = districtSvg(map);
    // Every other project's shape; the dots draw over them.
    const shapes = mirroredSvg(map, "projectShapes", "0");
    const clusters = L.layerGroup().addTo(map);
    const drawn = drawnRef.current;
    // Thin and dashed alignments get an invisible, wider band to hit: a
    // finger lands within 24px of the line either side.
    const hitWeight = window.matchMedia("(pointer: coarse)").matches ? 48 : 18;
    const select = (project: ListProject, shape: L.Path) => {
      const element = shape.getElement();
      // Focus comes back here when the project closes; a pointer shows no ring.
      if (element instanceof SVGElement)
        element.focus({ preventScroll: true, focusVisible: false } as FocusOptions);
      handlers.current.onSelect(project.id);
    };
    // An alignment or dot under the pointer comes out as its card's hover
    // brings it out, the rest left as they are.
    const point = (id: string) => {
      if (pointedRef.current === id) return;
      const previous = pointedRef.current;
      pointedRef.current = id;
      styleRef.current(previous, id);
    };
    const unpoint = (id: string) => {
      if (pointedRef.current !== id) return;
      pointedRef.current = null;
      styleRef.current(id);
    };
    const add = (project: ListProject): DrawnProject => {
      const color = statuses[project.status].color;
      const selected = isSelected(selectedRef, groupRef, project.id);
      const line = project.geometryType === "line";
      // A programme's line has no drawing of its own (its sections have):
      // it stands at its centre, as a dot.
      const drawing = project.geometry.length > 0;
      const district = isDistrict(project);
      // Proposed projects step back, shelved ones further; see project-map.css.
      // In Tidsreise, one whose status that year can't be told is faint.
      const faded =
        (project.status !== "proposed"
          ? ""
          : project.shelved
            ? " is-proposed is-shelved"
            : " is-proposed") + (isUncertain(project) ? " is-uncertain" : "");
      const mode = lineMode(project);
      const options = {
        className: faded.trim() || undefined,
        renderer: shapes.renderer,
        color,
        bubblingMouseEvents: false,
        fillColor: color,
        dashArray: areaDashes[project.status],
        ...projectStyle(project, selected),
        ...(district && {
          className: `project-district${faded}`,
          renderer: districts.renderer,
          dashArray: undefined,
          fill: false,
          lineJoin: "round" as const,
        }),
      };
      // A casing in the base map's tone keeps alignments crisp.
      const casing = line
        ? L.polyline(project.geometry, {
            className: `project-casing${faded}`,
            renderer: shapes.renderer,
            weight: options.weight + 4,
            opacity: 0.95,
            lineCap: "round",
            lineJoin: "round",
            interactive: false,
          }).addTo(group)
        : undefined;
      const shape = line
        ? L.polyline(project.geometry, {
            ...options,
            // Square ends, so a proposal's dashes are as long as they say.
            lineCap: project.status === "proposed" ? "butt" : "round",
            lineJoin: "round",
            dashArray: project.status === "proposed" ? proposedDashes : undefined,
          })
        : L.polygon(project.geometry, options);
      shape.addTo(group);
      // In the base map's tone, from project-map.css.
      const stripes = mode
        ? L.polyline(project.geometry, {
            className: `project-stripes${faded}`,
            renderer: shapes.renderer,
            lineCap: "butt",
            lineJoin: "round",
            interactive: false,
            ...lineInlay(selected, mode),
          }).addTo(group)
        : undefined;
      shape.on("click", (event) => {
        L.DomEvent.stopPropagation(event);
        select(project, shape);
      });
      const element = shape.getElement();
      let band: L.Polygon | undefined;
      if (district && element instanceof SVGElement) {
        band = L.polygon(project.geometry, {
          className: `district-band${faded}`,
          renderer: districts.renderer,
          color,
          fill: false,
          lineJoin: "round",
          interactive: false,
          ...districtBand(selected),
        }).addTo(group);
        districts.clipInside(band, element);
      }
      let hit: L.Polyline | L.Polygon | undefined;
      let reach: L.Polygon | undefined;
      if ((line || district) && element instanceof SVGElement) {
        // The band takes the pointer; the drawn line keeps focus and styling.
        element.style.pointerEvents = "none";
        const hitOptions = {
          className: "project-hit",
          renderer: shapes.renderer,
          opacity: 0,
          weight: hitWeight,
          lineCap: "round" as const,
          lineJoin: "round" as const,
          bubblingMouseEvents: false,
        };
        const target = district
          ? L.polygon(project.geometry, {
              ...hitOptions,
              renderer: districts.renderer,
              fill: false,
            })
          : L.polyline(project.geometry, hitOptions);
        hit = target.addTo(group);
        // Projects inside draw in a higher pane, so they still take the click.
        reach = district
          ? L.polygon(project.geometry, {
              ...hitOptions,
              renderer: districts.renderer,
              stroke: false,
              fillOpacity: 0,
            }).addTo(group)
          : undefined;
        for (const layer of reach ? [reach, target] : [target])
          layer
            .on("click", (event) => {
              L.DomEvent.stopPropagation(event);
              select(project, shape);
            })
            .on("mouseover", () => {
              element.classList.add("is-hovered");
              band?.getElement()?.classList.add("is-hovered");
              // An alignment comes out as when open, the rest left as they are.
              if (line) point(project.id);
            })
            .on("mouseout", () => {
              element.classList.remove("is-hovered");
              band?.getElement()?.classList.remove("is-hovered");
              if (line) unpoint(project.id);
            })
            .bindTooltip(projectTooltip(project), tooltipOptions);
      }
      if (element && !draw) {
        element.setAttribute("tabindex", "0");
        element.setAttribute("role", "button");
        element.setAttribute(
          "aria-label",
          `${project.title}, ${statuses[project.status].label}`,
        );
        element.setAttribute("data-project-id", project.id);
        element.addEventListener("keydown", (event) => {
          if (!(event instanceof KeyboardEvent)) return;
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            event.stopPropagation();
            handlers.current.onSelect(project.id);
          }
        });
      }
      if (!line && !district)
        shape.bindTooltip(projectTooltip(project), tooltipOptions);
      // Zoomed out, areas are a few pixels wide and alignments a scribble.
      const dot = L.circleMarker(
        line && drawing ? lineMidpoint(project.geometry) : project.center,
        {
          // Slides along with the tiles while the map zooms; see dotSvg.
          className: `project-dot leaflet-zoom-animated${faded}`,
          renderer: dotRenderer,
          radius: dotRadius(selected),
          weight: 2,
          fillColor: color,
          fillOpacity: 1,
          bubblingMouseEvents: false,
        },
      )
        .on("click", (event) => {
          L.DomEvent.stopPropagation(event);
          handlers.current.onSelect(project.id);
        })
        .on("mouseover", () => point(project.id))
        .on("mouseout", () => unpoint(project.id))
        .bindTooltip(projectTooltip(project), tooltipOptions);
      // Each add draws a new element, which picks up the current selection.
      dot.on("add", () => {
        const element = dot.getElement();
        if (!(element instanceof SVGElement)) return;
        element.classList.toggle("is-selected", isSelected(selectedRef, groupRef, project.id));
        // The dot fades in once, as it appears. Brought to the front on a
        // hover, it's moved in the DOM, which would play the fade again.
        element.addEventListener(
          "animationend",
          () => element.classList.add("is-shown"),
          { once: true },
        );
        // The shape is hidden while it's a dot, so the dot takes focus.
        if (!draw) {
          element.setAttribute("tabindex", "0");
          element.setAttribute("role", "button");
          element.setAttribute(
            "aria-label",
            `${project.title}, ${statuses[project.status].label}`,
          );
          element.setAttribute("data-project-dot", project.id);
          element.addEventListener("keydown", (event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              event.stopPropagation();
              handlers.current.onSelect(project.id);
            }
          });
        }
      });
      return {
        project,
        shape,
        casing,
        stripes,
        band,
        reach,
        hit,
        dot,
        bounds: line && drawing ? L.latLngBounds(project.geometry) : undefined,
        anchor: map.project(dot.getLatLng(), 0),
      };
    };
    const remove = ({ project, shape, casing, stripes, band, reach, hit, dot }: DrawnProject) => {
      if (pointedRef.current === project.id) pointedRef.current = null;
      for (const layer of [casing, band, shape, stripes, reach, hit])
        if (layer) group.removeLayer(layer);
      dots.removeLayer(dot);
    };
    const eligible = ({ project, bounds }: DrawnProject, zoom: number) => {
      // The open project stands on its own; a hovered one lights up its
      // group instead.
      if (isSelected(selectedRef, groupRef, project.id)) return false;
      return !(
        bounds &&
        zoom >= dotZoomOf(project) &&
        map
          .project(bounds.getNorthWest(), zoom)
          .distanceTo(map.project(bounds.getSouthEast(), zoom)) >
          clusterLineExtent
      );
    };
    // Groups are built zoom step by zoom step from the first grouped level
    // down, each level merging the groups of the one above. Zooming out only
    // merges groups and zooming in only splits them, and a group sits at
    // the mean of its members, so the same group is always in the same place.
    const groupsAt = (zoom: number, apart: ReadonlySet<DrawnProject>) => {
      const step = map.options.zoomSnap || 1;
      const levels: number[] = [];
      for (let level = clusterZoom - step; level > zoom; level -= step)
        levels.push(level);
      levels.push(zoom);
      type Node = { members: DrawnProject[]; at: L.Point };
      let nodes: Node[] = [];
      const placed = new Set<string>();
      for (const level of levels) {
        for (const entry of drawn.values())
          if (!apart.has(entry) && !placed.has(entry.project.id) && eligible(entry, level)) {
            placed.add(entry.project.id);
            nodes.push({ members: [entry], at: entry.anchor });
          }
        const radius = clusterRadius / map.getZoomScale(level, 0);
        const used = new Set<Node>();
        const merged: Node[] = [];
        for (const seed of nodes) {
          if (used.has(seed)) continue;
          const near = nodes.filter(
            (node) => !used.has(node) && node.at.distanceTo(seed.at) <= radius,
          );
          for (const node of near) used.add(node);
          const members = near.flatMap((node) => node.members);
          merged.push({
            members,
            at: members
              .reduce((sum, entry) => sum.add(entry.anchor), L.point(0, 0))
              .divideBy(members.length),
          });
        }
        nodes = merged;
      }
      return nodes.filter((node) => node.members.length > 1);
    };
    /** A group; one named for a place (`city`) is drawn as a pill. */
    type Group = { members: DrawnProject[]; at: L.Point; city?: string; hides?: string[] };
    /** A circle's width, by how many it holds. */
    const circleSize = (count: number) => (count < 10 ? 32 : count < 50 ? 38 : 44);
    /** About as wide as a place's pill is drawn: padding, name, gap and count. */
    const pillWidth = (place: string, count: number) =>
      36 + place.length * 7.6 + String(count).length * 7;
    // The groups each project can join, smallest first (see mapGroups).
    const chains = new WeakMap<ListProject, string[]>();
    const chainOf = ({ project }: DrawnProject) => {
      let chain = chains.get(project);
      if (!chain) chains.set(project, (chain = mapGroups(project.city, project.center)));
      return chain;
    };
    /** The smallest place in both chains, if any. */
    const common = (a: string[], b: string[]) => a.find((place) => b.includes(place));
    /** A place's chain from the place up, as a member's chain has it. */
    const chainFrom = (place: string, members: Iterable<DrawnProject>) => {
      for (const entry of members) {
        const chain = chainOf(entry);
        const at = chain.indexOf(place);
        if (at >= 0) return chain.slice(at);
      }
      return [place];
    };
    type Pill = {
      place: string;
      chain: string[];
      members: Set<DrawnProject>;
      at: L.Point;
      /** The cities it was built from, and where: their labels may go. */
      seeds: { city: string; at: L.Point }[];
    };
    /**
     * The groups at a zoom. Each city's projects gather at its centre, in a
     * pill carrying its name. Where pills would meet, they merge into the
     * smallest place holding both (an area, a county, a part of the
     * country), named for it and holding every project in it. The merging
     * is built level by level from the first grouped zoom down, as groupsAt
     * is, so zooming out only merges pills and zooming in only splits them.
     * The other projects group by distance; a group or dot that would lie
     * under a pill joins it if in its place, and otherwise stands clear.
     */
    const groupsWithPlaces = (zoom: number, keepClear: L.LatLngBounds | null): Group[] => {
      const live = [...drawn.values()].filter((entry) => eligible(entry, zoom));
      const byCity = new Map<string, DrawnProject[]>();
      for (const entry of live) {
        const city = chainOf(entry)[0];
        if (!city || mapGroupKind(city) !== "city") continue;
        byCity.set(city, [...(byCity.get(city) ?? []), entry]);
      }
      let pills: Pill[] = [];
      for (const [city, members] of byCity) {
        const center = placeCenter(city);
        if (!center || keepClear?.contains(center)) continue;
        const at = map.project(center, 0);
        pills.push({ place: city, chain: chainFrom(city, members), members: new Set(members), at, seeds: [{ city, at }] });
      }
      const overlaps = (a: Pill, b: Pill, scale: number) => {
        const d = a.at.subtract(b.at).multiplyBy(scale);
        // As wide as with a two-digit count, whatever they hold.
        return (
          Math.abs(d.x) < (pillWidth(a.place, 10) + pillWidth(b.place, 10)) / 2 + 6 &&
          Math.abs(d.y) < 32 + 6
        );
      };
      /** Pills merged into the place, holding every project in it. */
      const mergeInto = (place: string, merged: Pill[]) => {
        const weight = (pill: Pill) => Math.max(1, pill.members.size);
        const total = merged.reduce((sum, pill) => sum + weight(pill), 0);
        const at = merged
          .reduce((sum, pill) => sum.add(pill.at.multiplyBy(weight(pill))), L.point(0, 0))
          .divideBy(total);
        const members = new Set(merged.flatMap((pill) => [...pill.members]));
        for (const entry of live) if (chainOf(entry).includes(place)) members.add(entry);
        return {
          place,
          chain: chainFrom(place, members),
          members,
          at,
          seeds: merged.flatMap((pill) => pill.seeds),
        };
      };
      const step = map.options.zoomSnap || 1;
      for (let level = clusterZoom - step; level >= zoom - 1e-9; level -= step) {
        const scale = map.getZoomScale(level, 0);
        for (let merging = true; merging; ) {
          merging = false;
          pills.sort((a, b) => b.members.size - a.members.size || a.place.localeCompare(b.place));
          search: for (const a of pills)
            for (const b of pills) {
              if (a === b || !overlaps(a, b, scale)) continue;
              const place = common(a.chain, b.chain);
              // A whole part of the country only once most of it is in view.
              if (!place || (mapGroupKind(place) === "part" && level > partZoom)) continue;
              const inside = pills.filter((pill) => pill.chain.includes(place));
              const merged = mergeInto(place, inside);
              pills = [...pills.filter((pill) => !inside.includes(pill)), merged];
              merging = true;
              break search;
            }
        }
      }
      const scale = map.getZoomScale(zoom, 0);
      const under = (pill: Pill, at: L.Point, size: number) => {
        const d = at.subtract(pill.at).multiplyBy(scale);
        return (
          Math.abs(d.x) < pillWidth(pill.place, pill.members.size) / 2 + size / 2 + 4 &&
          Math.abs(d.y) < 16 + size / 2 + 4
        );
      };
      // The rest group by distance; a group or dot under a pill joins it.
      let rest: { members: DrawnProject[]; at: L.Point }[] = [];
      for (let round = 0; round < 4; round++) {
        const taken = new Set(pills.flatMap((pill) => [...pill.members]));
        rest = groupsAt(zoom, taken);
        const grouped = new Set(rest.flatMap((group) => group.members));
        const loose = live
          .filter((entry) => !taken.has(entry) && !grouped.has(entry) && zoom < dotZoomOf(entry.project))
          .map((entry) => ({ members: [entry], at: entry.anchor, size: dotRadius(false) * 2 + 4 }));
        const candidates = [
          ...rest.map((group) => ({ ...group, size: circleSize(group.members.length) })),
          ...loose,
        ];
        let changed = false;
        for (const group of candidates) {
          const pill = pills.find((pill) => under(pill, group.at, group.size));
          if (!pill) continue;
          // Only what's in its place: a pill is renamed by meeting pills
          // alone, level by level, never by what lies under it at one zoom.
          if (!group.members.every((entry) => chainOf(entry).includes(pill.place))) continue;
          for (const entry of group.members) pill.members.add(entry);
          changed = true;
          break;
        }
        if (!changed) break;
      }
      // Pills that would still meet, with no place in common short of a part
      // of the country, stand apart: the smaller steps up or down, clear of
      // the larger, as labels do.
      const shown = new Map<Pill, L.Point>();
      const box = (pill: Pill, at: L.Point) => ({ at: at.multiplyBy(scale), half: pillWidth(pill.place, pill.members.size) / 2 });
      for (const pill of [...pills].sort((a, b) => b.members.size - a.members.size)) {
        let at = pill.at;
        for (const [other, there] of shown) {
          const a = box(pill, at);
          const b = box(other, there);
          const d = a.at.subtract(b.at);
          if (Math.abs(d.x) >= a.half + b.half + 4 || Math.abs(d.y) >= 32 + 4) continue;
          const down = d.y > 0 || (d.y === 0 && pill.place > other.place) ? 1 : -1;
          at = L.point(at.x, (b.at.y + down * (32 + 4)) / scale);
        }
        shown.set(pill, at);
      }
      // Groups the pills don't hold stand clear of them too.
      const restShown = rest.map((group) => {
        const size = circleSize(group.members.length);
        // Where it stands, or else the nearest spot beside a pill that's
        // clear of them all.
        const from = group.at.multiplyBy(scale);
        const clear = (p: L.Point) =>
          [...shown].every(([other, there]) => {
            const b = box(other, there);
            const d = p.subtract(b.at);
            return Math.abs(d.x) >= size / 2 + b.half + 4 || Math.abs(d.y) >= size / 2 + 16 + 4;
          });
        let at = group.at;
        if (!clear(from)) {
          const spots = [...shown].flatMap(([other, there]) => {
            const b = box(other, there);
            const dx = size / 2 + b.half + 5;
            const dy = size / 2 + 16 + 5;
            return [
              L.point(from.x, b.at.y - dy),
              L.point(from.x, b.at.y + dy),
              L.point(b.at.x - dx, from.y),
              L.point(b.at.x + dx, from.y),
            ];
          });
          const best = spots
            .filter(clear)
            .sort((a, b) => a.distanceTo(from) - b.distanceTo(from))[0];
          if (best) at = best.divideBy(scale);
        }
        return { ...group, at };
      });
      // A project alone is no group: it shows as its dot, and the city's
      // name as the base map's label beside it.
      return [
        ...pills.filter((pill) => pill.members.size > 1).map((pill) => ({
          members: [...pill.members],
          at: shown.get(pill) ?? pill.at,
          city: pill.place,
          // The labels of the cities under it go; others it holds stay.
          hides: pill.seeds
            .filter(({ at }) => {
              const d = at.subtract(pill.at).multiplyBy(scale);
              return Math.abs(d.x) < pillWidth(pill.place, pill.members.size) / 2 + 24 && Math.abs(d.y) < 28;
            })
            .map(({ city }) => city),
        })),
        ...restShown,
      ];
    };
    // Group markers by their members; an unchanged group keeps its marker.
    const groupMarkers = new Map<string, L.Marker>();
    const groupOf = groupOfRef.current;
    const cluster = () => {
      groupOf.clear();
      const zoom = map.getZoom();
      const grouped = new Set<string>();
      const kept = new Set<string>();
      // The open project's shape stays clear: a group that would sit on it
      // shows its projects one by one instead.
      const open = selectedRef.current
        ? drawn.get(selectedRef.current)?.project
        : undefined;
      const keepClear =
        open && open.geometry.length > 1
          ? L.latLngBounds(open.geometry).pad(0.15)
          : null;
      const groups =
        zoom < clusterZoom
          ? groupsWithPlaces(zoom, keepClear).filter(
              ({ at, city }) => city || !keepClear?.contains(map.unproject(at, 0)),
            )
          : [];
      for (const { members, at, city, hides } of groups) {
        const list = members.map((entry) => entry.project);
        const key = list
          .map((project) => project.id)
          .sort()
          .join(" ");
        kept.add(key);
        for (const project of list) grouped.add(project.id);
        let marker = groupMarkers.get(key);
        // A group gaining or losing its city's name is drawn afresh.
        if (marker && (marker.getElement()?.getAttribute("data-city") ?? undefined) !== city) {
          clusters.removeLayer(marker);
          marker = undefined;
        }
        if (!marker) {
          const where = map.unproject(at, 0);
          marker = L.marker(where, {
            icon: clusterIcon(list.length, city),
            keyboard: true,
            bubblingMouseEvents: false,
          })
            .addTo(clusters)
            .bindTooltip(clusterTooltip(list.length, city), {
              ...tooltipOptions,
              sticky: false,
              // A pill is centred on its corner; the tooltip clears its top.
              offset: [0, city ? -18 : -4],
            })
            .on("click", (event) => {
              L.DomEvent.stopPropagation(event);
              zoomToGroup(list, city);
            });
          const element = marker.getElement();
          element?.setAttribute("aria-label", clusterLabel(list.length, city));
          element?.setAttribute("data-cluster", key);
          if (city) element?.setAttribute("data-city", city);
          groupMarkers.set(key, marker);
        }
        for (const project of list) groupOf.set(project.id, marker);
        const where = map.unproject(at, 0);
        if (!marker.getLatLng().equals(where)) marker.setLatLng(where);
        marker.getElement()?.setAttribute("data-hides", (hides ?? []).join("|"));
        marker
          .getElement()
          ?.classList.toggle(
            "is-highlighted",
            list.some((project) => project.id === highlightedRef.current),
          );
      }
      for (const [key, marker] of groupMarkers)
        if (!kept.has(key)) {
          clusters.removeLayer(marker);
          groupMarkers.delete(key);
        }
      let dotted = false;
      for (const {
        project,
        shape,
        casing,
        stripes,
        band,
        reach,
        hit,
        dot,
      } of drawn.values()) {
        const ungrouped = !grouped.has(project.id);
        const small = zoom < dotZoomOf(project);
        // A project shows as its shape or its dot, never both.
        const shown = ungrouped && !small;
        for (const layer of [shape, casing, stripes, band, reach, hit]) {
          const element = layer?.getElement();
          if (element instanceof SVGElement)
            element.style.display = shown ? "" : "none";
          if (!shown) layer?.closeTooltip();
        }
        if (!(ungrouped && small)) dots.removeLayer(dot);
        else if (!dots.hasLayer(dot)) {
          dots.addLayer(dot);
          dotted = true;
        }
      }
      // New dots land on top; all of them restack by status, the open and
      // hovered ones over the rest.
      if (dotted)
        for (const entry of stacked())
          if (dots.hasLayer(entry.dot)) entry.dot.bringToFront();
      const mark = (at: L.LatLng, size: number): ProjectMarks["features"][number] => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: [at.lng, at.lat] },
        properties: { size },
      });
      // A pill, wider than tall, is marked by a row of squares its height.
      const pillMarks = (marker: L.Marker) => {
        const box = marker.getElement()?.firstElementChild?.getBoundingClientRect();
        if (!box?.height) return [];
        const at = map.latLngToContainerPoint(marker.getLatLng());
        const steps = Math.max(1, Math.ceil(box.width / box.height));
        const span = box.width - box.height;
        return Array.from({ length: steps }, (_, index) =>
          mark(
            map.containerPointToLatLng(
              at.add([steps > 1 ? -span / 2 + (span * index) / (steps - 1) : 0, 0]),
            ),
            box.height,
          ),
        );
      };
      const cities: string[] = [];
      marksRef.current = {
        type: "FeatureCollection",
        cities,
        features: [
          ...[...groupMarkers.values()].flatMap((marker) => {
            const city = marker.getElement()?.getAttribute("data-city");
            const hides = marker.getElement()?.getAttribute("data-hides");
            if (!city)
              return [mark(marker.getLatLng(), (marker.options.icon?.options.iconSize as L.PointTuple)[0])];
            if (hides) cities.push(...hides.split("|"));
            return pillMarks(marker);
          }),
          ...[...drawn.values()]
            .filter(({ dot }) => dots.hasLayer(dot))
            .map(({ dot }) => mark(dot.getLatLng(), dot.getRadius() * 2 + 2)),
        ],
      };
      pushMarks.current();
    };
    /** Whether a project is drawn over the rest: open, or hovered unless a proposal. */
    const isUp = ({ project }: DrawnProject) =>
      isSelected(selectedRef, groupRef, project.id) ||
      (project.status !== "proposed" &&
        (project.id === highlightedRef.current || project.id === pointedRef.current));
    /** The projects in drawing order, lowest first. */
    const stacked = () =>
      [...drawn.values()].sort((a, b) => Number(isUp(a)) - Number(isUp(b)) || byStack(a, b));
    const layersOf = ({ casing, band, shape, stripes, reach, hit, dot }: DrawnProject) => [
      casing,
      band,
      shape,
      stripes,
      reach,
      hit,
      dots.hasLayer(dot) ? dot : undefined,
    ];
    /** A project's layers back to their place in the drawing order. */
    const settle = (entry: DrawnProject) => {
      const order = stacked();
      const above = order.slice(order.indexOf(entry) + 1);
      for (const layer of layersOf(entry)) {
        const element = layer?.getElement();
        const parent = element?.parentNode;
        if (!element || !parent) continue;
        let next: Element | null = null;
        find: for (const other of above)
          for (const layer of layersOf(other)) {
            const candidate = layer?.getElement();
            if (candidate?.parentNode === parent) {
              next = candidate;
              break find;
            }
          }
        if (element.nextSibling !== next) parent.insertBefore(element, next);
      }
    };
    // Zooms in far enough to frame the group, at least one step, in the
    // part of the map no sheet covers.
    const zoomToGroup = (list: ListProject[], city?: string) => {
      const bounds = L.latLngBounds(list.flatMap(projectPoints));
      // A city's pill opens on the city, with its projects in view.
      const extent = city ? mapGroupExtent(city) : undefined;
      if (extent) bounds.extend(L.latLngBounds(extentPoints(extent)));
      const topLeft = L.point(48 + (handlers.current.leftInset?.() ?? 0), 48);
      const bottomRight = L.point(48, 48 + (handlers.current.bottomInset?.() ?? 0));
      const zoom = Math.min(
        Math.max(
          map.getBoundsZoom(bounds, false, topLeft.add(bottomRight)),
          map.getZoom() + 1,
        ),
        map.getMaxZoom(),
      );
      const center = map.unproject(
        map
          .project(bounds.getSouthWest(), zoom)
          .add(map.project(bounds.getNorthEast(), zoom))
          .divideBy(2)
          .add(bottomRight.subtract(topLeft).divideBy(2)),
        zoom,
      );
      if (reducedMotion()) map.setView(center, zoom, { animate: false });
      else map.flyTo(center, zoom, { duration: 0.6 });
    };
    const style = (id: string | null) => {
      const entry = id ? drawn.get(id) : undefined;
      if (!id || !entry) return;
      const { project, shape, casing, stripes, band, dot } = entry;
      const selected = isSelected(selectedRef, groupRef, id);
      const emphasized =
        selected || id === highlightedRef.current || id === pointedRef.current;
      // The open project stays at full strength; the rest step back.
      for (const layer of [shape, casing, stripes, band, dot])
        layer?.getElement()?.classList.toggle("is-selected", selected);
      const shapeOptions = projectStyle(project, emphasized);
      const color = statuses[project.status].color;
      // Hovered, an alignment or dot brightens too; open, it keeps its colour.
      const lit = emphasized && !selected;
      shape.setStyle({
        ...shapeOptions,
        color: lit && project.geometryType === "line" ? brighter(color) : color,
      });
      dot.setStyle({ fillColor: lit ? brighter(color) : color });
      casing?.setStyle({ weight: shapeOptions.weight + 4 });
      const mode = lineMode(project);
      if (mode) stripes?.setStyle(lineInlay(emphasized, mode));
      band?.setStyle(districtBand(emphasized));
      // A dot under the pointer keeps its size; open or its card hovered, it grows.
      dot.setRadius(dotRadius(selected || id === highlightedRef.current));
      const group = groupOf.get(id);
      // Inside a group, the group lights up in its place.
      group
        ?.getElement()
        ?.classList.toggle(
          "is-highlighted",
          groupOf.get(highlightedRef.current ?? "") === group,
        );
      if (group) return;
      // Open or hovered, a project comes up (a proposal only while open),
      // and goes back to its place after.
      const up = isUp(entry);
      const element = shape.getElement();
      const wasFocused = element === document.activeElement;
      if (up) {
        raise(entry);
        if (dots.hasLayer(dot)) dot.bringToFront();
      } else settle(entry);
      if (wasFocused && element instanceof SVGElement)
        element.focus({ preventScroll: true });
      if (up) shape.closeTooltip();
    };
    // A hovered card's project shows its tooltip centred over it: over the
    // group it sits in, its dot, the midpoint of its line or the top of its
    // area, kept on the map for an area larger than the view. Only while
    // most of it is in sight, not off the map or under a panel over it.
    const hint = L.tooltip({
      ...tooltipOptions,
      sticky: false,
      interactive: false,
    });
    let hintId: string | null = null;
    const placeHint = () => {
      const id = highlightedRef.current;
      const entry = id ? drawn.get(id) : undefined;
      if (!id || !entry || id === selectedRef.current) {
        hint.remove();
        hintId = null;
        return;
      }
      const { project, dot } = entry;
      const group = groupOf.get(id);
      const line = project.geometryType === "line";
      const point = group || dots.hasLayer(dot);
      const area = !point && !line;
      const size = map.getSize();
      const inSight = L.bounds(
        [Math.min(handlers.current.leftInset?.() ?? 0, size.x), 0],
        [size.x, Math.max(0, size.y - (handlers.current.bottomInset?.() ?? 0))],
      );
      const pixels = point
        ? []
        : projectPoints(project).map((latLng) => map.latLngToContainerPoint(latLng));
      const shown = point
        ? inSight.contains(map.latLngToContainerPoint((group ?? dot).getLatLng()))
        : line
          ? lineInSight(pixels, inSight) > 0.5
          : areaInSight(pixels, inSight) > 0.5;
      if (!shown) {
        hint.remove();
        hintId = null;
        return;
      }
      // An area's top, within the part of it in sight.
      const top = area
        ? L.bounds(
            pixels.map((pixel) =>
              L.point(
                Math.min(Math.max(pixel.x, inSight.min!.x), inSight.max!.x),
                Math.min(Math.max(pixel.y, inSight.min!.y), inSight.max!.y),
              ),
            ),
          )
        : undefined;
      const at = group
        ? group.getLatLng()
        : top
          ? map.containerPointToLatLng([
              (top.min!.x + top.max!.x) / 2,
              top.min!.y,
            ])
          : dot.getLatLng();
      // Clear of the marker or line the tooltip points at. A group's size
      // comes from its icon: measuring it would force a layout mid-hover.
      const lift = group
        ? L.point(group.options.icon?.options.iconSize ?? [32, 32]).y / 2
        : dots.hasLayer(dot)
          ? dotRadius(true) + 1
          : line
            ? projectStyle(project, true).weight / 2
            : 2;
      hint.options.offset = [0, -(lift + 4)];
      if (hintId !== id) hint.setContent(projectTooltip(project));
      hintId = id;
      hint.setLatLng(at);
      if (!map.hasLayer(hint)) hint.addTo(map);
    };
    // Projects that stay keep their layers; changed ones are drawn afresh.
    const drawProjects = (projects: ListProject[]) => {
      const wanted = new Map(projects.map((project) => [project.id, project]));
      let changed = false;
      for (const [id, entry] of drawn)
        if (wanted.get(id) !== entry.project) {
          remove(entry);
          drawn.delete(id);
          changed = true;
        }
      const kept = drawn.size;
      const order = [...wanted.values()].map(
        (project) => drawn.get(project.id) ?? add(project),
      );
      const added = order.length > kept;
      changed ||= added;
      // Grouping follows the order the projects come in; stacking goes by
      // kind and status (see byStack).
      const before = [...drawn.keys()].join();
      drawn.clear();
      for (const entry of order) drawn.set(entry.project.id, entry);
      if (!changed && before === [...drawn.keys()].join()) return;
      // New shapes land on top; all of them restack as if drawn afresh.
      if (added) {
        const focused = document.activeElement;
        for (const entry of [...order].sort(byStack)) raise(entry);
        if (focused instanceof SVGElement && focused !== document.activeElement)
          focused.focus({ preventScroll: true });
      }
      cluster();
      // A project open as the map draws, as on a project's own page, is
      // marked selected like one opened later.
      style(selectedRef.current);
      for (const id of groupRef.current) style(id);
      style(highlightedRef.current);
      placeHint();
    };
    styleRef.current = (...ids) => {
      for (const id of ids) style(id);
      placeHint();
    };
    clusterRef.current = () => {
      cluster();
      placeHint();
    };
    drawProjectsRef.current = drawProjects;
    const regroup = clusterRef.current;
    map.on("zoomend", regroup);
    map.on("moveend", placeHint);
    return () => {
      map.off("zoomend", regroup);
      map.off("moveend", placeHint);
      hint.remove();
      clusterRef.current = () => {};
      styleRef.current = () => {};
      drawProjectsRef.current = () => {};
      groupOf.clear();
      group.remove();
      dots.remove();
      dotRenderer.remove();
      shapes.remove();
      districts.remove();
      clusters.remove();
      drawn.clear();
    };
  }, [ready, draw]);
  useEffect(() => {
    drawProjectsRef.current(projects);
  }, [projects, ready, draw]);
  // Only the projects whose state changed are touched.
  useEffect(() => {
    const previous = selectedRef.current;
    selectedRef.current = selectedId;
    if (previous === selectedId) return;
    // The panel names the open project, so its tooltip goes. Leaflet reopens
    // it on the click, and Firefox sends no mouseout as the map moves the
    // dot or line from under the pointer, so it would stay where it was
    // pressed. Hovering the shape again brings it back.
    const opened = selectedId ? drawnRef.current.get(selectedId) : undefined;
    if (opened)
      for (const layer of [opened.shape, opened.reach, opened.hit, opened.dot])
        layer?.closeTooltip();
    // The open project leaves its group, and a closed one may rejoin it.
    clusterRef.current();
    styleRef.current(previous, selectedId);
  }, [selectedId]);
  const groupKey = selectedGroup.join(" ");
  useEffect(() => {
    const previous = groupRef.current;
    const next = new Set(groupKey ? groupKey.split(" ") : []);
    groupRef.current = next;
    if (!previous.size && !next.size) return;
    for (const id of next) {
      const entry = drawnRef.current.get(id);
      if (entry)
        for (const layer of [entry.shape, entry.reach, entry.hit, entry.dot])
          layer?.closeTooltip();
    }
    clusterRef.current();
    styleRef.current(...previous, ...next);
  }, [groupKey]);
  useEffect(() => {
    osmSelect.current = osm?.onSelect;
  });
  const osmLines = osm?.lines;
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !osmLines?.length) return;
    // Just under the overlay pane, which holds the projects.
    if (!map.getPane("osm")) map.createPane("osm").style.zIndex = "390";
    const group = L.layerGroup().addTo(map);
    const hitWeight = window.matchMedia("(pointer: coarse)").matches ? 26 : 16;
    const drawn = new Map<
      string,
      { item: OsmLine; casing: L.Polyline; line: L.Polyline; hit?: L.Polyline }
    >();
    // Casings first, so no candidate's halo cuts through another's line.
    const casings = osmLines.map((item) =>
      L.polyline(item.candidate.lines, {
        pane: "osm",
        className: "osm-casing",
        weight: osmLineWeight(false) + 4,
        opacity: item.state === "dismissed" ? 0.4 : 0.9,
        lineCap: "round",
        lineJoin: "round",
        interactive: false,
      }).addTo(group),
    );
    osmLines.forEach((item, index) => {
      const { candidate, state } = item;
      const line = L.polyline(candidate.lines, {
        pane: "osm",
        className: "osm-line",
        color: osmColors[candidate.kind],
        weight: osmLineWeight(false),
        opacity: state === "dismissed" ? 0.45 : 1,
        dashArray: candidate.status === "proposed" ? osmDots : undefined,
        lineCap: "round",
        lineJoin: "round",
        interactive: false,
      }).addTo(group);
      const element = line.getElement();
      element?.setAttribute("data-osm-id", candidate.id);
      element?.setAttribute("data-osm-state", state);
      drawn.set(candidate.id, { item, casing: casings[index], line });
    });
    for (const [id, entry] of drawn) {
      entry.hit = L.polyline(entry.item.candidate.lines, {
        pane: "osm",
        className: "project-hit",
        opacity: 0,
        weight: hitWeight,
        lineCap: "round",
        lineJoin: "round",
        // Drawing, the map takes the click: a side of the drawing over the
        // line comes first (see `add`).
        bubblingMouseEvents: draw,
      })
        .addTo(group)
        .on("click", (event) => {
          if (draw) {
            entry.hit?.closeTooltip();
            return;
          }
          L.DomEvent.stopPropagation(event);
          osmSelect.current?.(id);
        })
        .on("mouseover", () =>
          entry.line.getElement()?.classList.add("is-hovered"),
        )
        .on("mouseout", () =>
          entry.line.getElement()?.classList.remove("is-hovered"),
        )
        .bindTooltip(osmTooltip(entry.item, draw), tooltipOptions);
      entry.hit.getElement()?.setAttribute("data-osm-hit", id);
    }
    const style = (id: string | null) => {
      const entry = id && drawn.get(id);
      if (!entry) return;
      const selected = id === osmSelected.current;
      const weight = osmLineWeight(selected);
      entry.line.setStyle({ weight });
      entry.casing.setStyle({ weight: weight + 4 });
      for (const layer of [entry.line, entry.casing])
        layer.getElement()?.classList.toggle("is-selected", selected);
      if (!selected) return;
      entry.casing.bringToFront();
      entry.line.bringToFront();
      entry.hit?.bringToFront();
      entry.hit?.closeTooltip();
    };
    osmStyle.current = style;
    style(osmSelected.current);
    if (draw)
      return () => {
        osmStyle.current = () => {};
        group.remove();
      };
    const deselect = () => osmSelect.current?.(null);
    map.on("click", deselect);
    return () => {
      map.off("click", deselect);
      osmStyle.current = () => {};
      group.remove();
    };
  }, [ready, draw, osmLines]);
  const osmSelectedId = osm?.selectedId ?? null;
  useEffect(() => {
    const previous = osmSelected.current;
    osmSelected.current = osmSelectedId;
    if (previous === osmSelectedId) return;
    osmStyle.current(previous);
    osmStyle.current(osmSelectedId);
  }, [osmSelectedId]);
  // Snapping loads its lines for the view as the map moves.
  const snapStatus = useRef(onSnapStatus);
  useEffect(() => {
    snapStatus.current = onSnapStatus;
  }, [onSnapStatus]);
  const [snapKit, setSnapKit] = useState(snapLoaded);
  useEffect(() => {
    if (!draw || !snap || snapKit) return;
    let gone = false;
    // Until it's in, the drawing goes unsnapped, as while lines load.
    snapStatus.current?.("loading");
    loadSnapKit().then(
      (kit) => {
        if (!gone) setSnapKit(kit);
      },
      () => {
        snapCode = null;
        if (!gone) snapStatus.current?.("error");
      },
    );
    return () => {
      gone = true;
    };
  }, [draw, snap, snapKit]);
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !draw || !snap || !snapKit) return;
    const source = snapKit.snapSource();
    const outlines = geometryType === "area";
    const report = () =>
      snapStatus.current?.(
        source.status(worldView(map.getBounds()), map.getZoom(), outlines),
      );
    const load = () => {
      source.load(worldView(map.getBounds().pad(0.1)), map.getZoom(), outlines);
      report();
    };
    load();
    map.on("moveend", load);
    const unsubscribe = source.subscribe(report);
    return () => {
      map.off("moveend", load);
      unsubscribe();
    };
  }, [ready, draw, snap, snapKit, geometryType]);
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !draw) return;
    const group = L.layerGroup().addTo(map);
    const area = geometryType === "area";
    const commit = (next: Point[], picked?: number[]) =>
      handlers.current.commit(next, picked);
    const toPoint = (latlng: L.LatLng): Point => [latlng.lat, latlng.lng];
    // Clicks on the map draw on from a point while one is set to.
    const from =
      extendFrom !== null && extendFrom < points.length ? extendFrom : null;
    const drawing = from !== null || !points.length;
    // A route's first point grows it backwards.
    const backwards = !area && points.length > 1 && from === 0;
    const end = from ?? points.length - 1;
    // New points in order away from the point they go on from, and the
    // last of them, to draw on from next.
    const extended = (added: Point[]) =>
      backwards
        ? { next: [...added.toReversed(), ...points], last: 0 }
        : {
            next: [...points.slice(0, end + 1), ...added, ...points.slice(end + 1)],
            last: end + added.length,
          };
    const outline = (list: Point[]) =>
      area && list.length > 2
        ? L.polygon(list, { ...drawStroke, fillOpacity: 0.18, weight: 2.5 })
        : L.polyline(list, { ...drawStroke, weight: 3 });
    let shape = outline(points).addTo(group);
    // While a handle moves, the outline follows it without a re-render.
    const reshape = (list: Point[]) => {
      if ((area && list.length > 2) !== shape instanceof L.Polygon) {
        shape.remove();
        shape = outline(list).addTo(group);
      } else shape.setLatLngs(list);
    };
    // Fine pointers see where the next point lands before placing it.
    const preview = L.polyline([], {
      ...drawStroke,
      weight: 2,
      opacity: 0.7,
      dashArray: "4 6",
    }).addTo(group);
    const midpoints = L.layerGroup().addTo(group);
    const hover = window.matchMedia("(hover: hover)").matches;

    // Snapping to OpenStreetMap: off while Alt is held, for a free point.
    let free = false;
    const families = area ? allFamilies : lineFamilies;
    // Snapping's code, if it's in. If not, it's awaited below and the drawing
    // goes unsnapped until it lands, without being drawn again then: a
    // handle held as it lands would otherwise be dropped.
    let kit = snap ? snapLoaded : null;
    const network = (): SnapNetwork | null =>
      snap && !free && kit ? kit.snapSource().network(map.getZoom()) : null;
    const unit = () => pixel(map.getZoom());
    const ring = L.marker([0, 0], {
      icon: snapIcon,
      interactive: false,
      keyboard: false,
      zIndexOffset: 2000,
    });
    const showSnap = (spot: Spot | null) => {
      if (!spot) {
        ring.remove();
        return;
      }
      const icon = spot.node === undefined ? snapIcon : snapCornerIcon;
      if (ring.options.icon !== icon) ring.setIcon(icon);
      ring.setLatLng(toLatLng(spot.at)).addTo(group);
    };
    const snapTo = (net: SnapNetwork, latlng: L.LatLng, prefer?: Spot | null) =>
      net.nearest(
        toWorld(toPoint(latlng)),
        (hover ? snapReach.fine : snapReach.coarse) * unit(),
        { families, prefer },
      );
    // Where the drawing goes on from, when that lies on a line.
    const anchor = points[end];
    const anchorSpot = (net: SnapNetwork) =>
      anchor
        ? net.nearest(toWorld(anchor), 2 * unit(), { families, cornerRadius: 2 * unit() })
        : null;
    /**
     * The points a click at `latlng` adds, away from the end: the snapped
     * spot, and before it the way along the line from the end, when both
     * lie on one and it doesn't go a long way round.
     */
    const placed = (latlng: L.LatLng): { added: Point[]; spot: Spot | null } => {
      const net = network();
      if (!net) return { added: [toPoint(latlng)], spot: null };
      const from = anchorSpot(net);
      const spot = snapTo(net, latlng, from);
      if (!spot) return { added: [toPoint(latlng)], spot: null };
      if (from) {
        const straight = lengthOf([from.at, spot.at]);
        const path =
          straight > 4 * unit()
            ? net.route(from, spot, straight * 1.7 + 30 * unit())
            : null;
        if (path)
          return {
            added: simplifyWorld([from.at, ...path], unit() / 2)
              .slice(1)
              .map(toLatLng),
            spot,
          };
      }
      return { added: [toLatLng(spot.at)], spot };
    };
    // A handle being dragged lands on the line under it.
    const snapHandle = (marker: L.Marker) => {
      const net = network();
      const spot = net && snapTo(net, marker.getLatLng());
      if (spot) marker.setLatLng(toLatLng(spot.at));
      showSnap(spot);
    };
    const snappedPoint = (latlng: L.LatLng) => {
      const net = network();
      const spot = net && snapTo(net, latlng);
      return spot ? toLatLng(spot.at) : toPoint(latlng);
    };

    // Set while a handle is dragged, so the preview stays out of the way.
    let editing = false;
    vertexMarkers.current = [];
    const startEditing = () => {
      editing = true;
      preview.setLatLngs([]);
      midpoints.remove();
    };
    points.forEach((point, index) => {
      const vertex = L.marker(point, {
        icon: vertexIcon,
        draggable: true,
        autoPan: true,
        keyboard: false,
        zIndexOffset: 1000,
      }).addTo(group);
      vertexMarkers.current.push(vertex);
      const moved = () => {
        const next = [...points];
        next[index] = toPoint(vertex.getLatLng());
        return next;
      };
      vertex
        .on("dragstart", () => {
          startEditing();
          ghost.remove();
        })
        .on("drag", () => {
          snapHandle(vertex);
          reshape(moved());
        })
        // What's picked stays picked, so drawing goes on.
        .on("dragend", () => commit(moved(), [...handlers.current.picked]))
        .on("click", (event: L.LeafletMouseEvent) => {
          const { shiftKey, ctrlKey, metaKey } = event.originalEvent;
          handlers.current.pick?.(
            index,
            shiftKey ? "range" : ctrlKey || metaKey ? "toggle" : "one",
          );
        });
    });
    const sides =
      points.length > 1
        ? area && points.length > 2
          ? points.length
          : points.length - 1
        : 0;
    const inserted = (side: number, point: Point) => [
      ...points.slice(0, side + 1),
      point,
      ...points.slice(side + 1),
    ];
    // The closest spot on a side within reach of the pointer, away from corners.
    const reach = hover ? 10 : 18;
    const near = (cursor: L.Point) => {
      let best: { side: number; spot: L.Point; distance: number } | null = null;
      for (let side = 0; side < sides; side++) {
        const a = map.latLngToContainerPoint(points[side]);
        const b = map.latLngToContainerPoint(
          points[(side + 1) % points.length],
        );
        const spot = L.LineUtil.closestPointOnSegment(cursor, a, b);
        const distance = cursor.distanceTo(spot);
        if (
          distance <= reach &&
          spot.distanceTo(a) > 12 &&
          spot.distanceTo(b) > 12 &&
          (!best || distance < best.distance)
        )
          best = { side, spot, distance };
      }
      return (
        best && {
          side: best.side,
          latlng: map.containerPointToLatLng(best.spot),
        }
      );
    };
    // Fine pointers get a handle that slides along the outline under the
    // cursor: click to add a point there, or drag it into place.
    let ghostSide = 0;
    const ghost = L.marker([0, 0], {
      icon: midpointIcon,
      draggable: true,
      autoPan: true,
      keyboard: false,
    });
    const ghostInserted = () => inserted(ghostSide, toPoint(ghost.getLatLng()));
    ghost
      .on("dragstart", startEditing)
      .on("drag", () => {
        snapHandle(ghost);
        reshape(ghostInserted());
      })
      .on("dragend", () => commit(ghostInserted()))
      .on("click", () =>
        commit(inserted(ghostSide, snappedPoint(ghost.getLatLng()))),
      );
    // Touch has no hover, so each side gets a fixed handle at its middle.
    if (!hover)
      for (let side = 0; side < sides; side++) {
        const a = points[side];
        const b = points[(side + 1) % points.length];
        const handle = L.marker([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], {
          icon: midpointIcon,
          draggable: true,
          autoPan: true,
          keyboard: false,
        }).addTo(midpoints);
        const placedHandle = () => inserted(side, toPoint(handle.getLatLng()));
        handle
          .on("dragstart", startEditing)
          .on("drag", () => {
            snapHandle(handle);
            reshape(placedHandle());
          })
          .on("dragend", () => commit(placedHandle()))
          .on("click", () => commit(placedHandle()));
      }
    // A railway or road from OpenStreetMap under the pointer. None while
    // points are picked, which draws (project-map.css).
    const osmUnder = (event: MouseEvent) =>
      event.target instanceof Element
        ? event.target.closest("[data-osm-hit]")?.getAttribute("data-osm-hit")
        : null;
    // A tap on a side adds a point there; on a line from OpenStreetMap, makes
    // it the drawing; anywhere else draws on, or lets
    // what's picked go.
    const add = (event: L.LeafletMouseEvent) => {
      free = event.originalEvent.altKey;
      const spot = near(event.containerPoint);
      if (spot) commit(inserted(spot.side, snappedPoint(spot.latlng)));
      else if (osmUnder(event.originalEvent)) {
        osmSelect.current?.(osmUnder(event.originalEvent) ?? null);
      } else if (drawing) {
        const { next, last } = extended(placed(event.latlng).added);
        commit(next, [last]);
      } else if (handlers.current.picked.length) handlers.current.pick?.(null, "one");
    };
    const element = map.getContainer();
    let pointer: MouseEvent | null = null;
    const track = (event: MouseEvent) => {
      pointer = event;
      free = event.altKey;
      if (editing) return;
      const cursor = map.mouseEventToContainerPoint(event);
      const onVertex =
        event.target instanceof Element && event.target.closest(".draw-vertex");
      const spot = hover && !onVertex ? near(cursor) : null;
      if (spot) {
        ghostSide = spot.side;
        ghost.setLatLng(spot.latlng).addTo(group);
      } else ghost.remove();
      if (onVertex || spot || !drawing || osmUnder(event)) {
        preview.setLatLngs([]);
        showSnap(null);
        return;
      }
      const next = placed(map.containerPointToLatLng(cursor));
      showSnap(next.spot);
      const last = points[end];
      preview.setLatLngs(
        !last
          ? []
          : area && points.length > 1
            ? [last, ...next.added, points[(end + 1) % points.length]]
            : [last, ...next.added],
      );
    };
    const leave = () => {
      pointer = null;
      if (editing) return;
      preview.setLatLngs([]);
      ghost.remove();
      showSnap(null);
    };
    // Pressing or letting go of Alt shows at once where a click lands.
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Alt") return;
      free = event.type === "keydown";
      if (!pointer) return;
      // Alone, Alt would move focus to the browser's menu.
      event.preventDefault();
      track(pointer);
    };
    map.on("click", add);
    element.addEventListener("mousemove", track);
    element.addEventListener("mouseleave", leave);
    window.addEventListener("keydown", key);
    window.addEventListener("keyup", key);
    // New lines in view while the pointer rests: show what it snaps to.
    let unsubscribe = () => {};
    let disposed = false;
    const listen = (loaded: SnapKit) => {
      kit = loaded;
      unsubscribe = loaded.snapSource().subscribe(() => {
        if (pointer && !editing) track(pointer);
      });
    };
    if (kit) listen(kit);
    else if (snap)
      // The effect above reports a failure.
      loadSnapKit().then(
        (loaded) => {
          if (disposed) return;
          listen(loaded);
          if (pointer && !editing) track(pointer);
        },
        () => {},
      );
    return () => {
      disposed = true;
      map.off("click", add);
      element.removeEventListener("mousemove", track);
      element.removeEventListener("mouseleave", leave);
      window.removeEventListener("keydown", key);
      window.removeEventListener("keyup", key);
      unsubscribe();
      vertexMarkers.current = [];
      group.remove();
    };
  }, [points, ready, draw, geometryType, extendFrom, snap]);
  // Picked points stand out; their markers stay as they are.
  useEffect(() => {
    if (!ready || !draw) return;
    const picked = new Set(pickedPoints);
    vertexMarkers.current.forEach((marker, index) =>
      marker.getElement()?.classList.toggle("draw-vertex-picked", picked.has(index)),
    );
  }, [pickedPoints, points, ready, draw, geometryType, extendFrom, snap]);
  const layerActions: SheetAction[] = [
    ...layerOptions.map(({ value, label, swatch }) => ({
      id: value,
      label,
      icon: <span className={cx(layerThumb, "bg-surface", swatch)} />,
      selected: layer === value,
      onSelect: () => setLayer(value),
      // The sheet stays open, so layers can be compared and overlays set.
      keepsOpen: true,
    })),
    ...overlays.map((overlay, index) => ({
      id: `overlay-${index}`,
      label: overlay.label,
      icon: (
        <span className={overlay.nested ? nestedThumb : cx(layerThumb, "bg-surface-muted")}>
          {overlay.icon}
        </span>
      ),
      checked: overlay.on,
      onSelect: overlay.onToggle,
      keepsOpen: true,
      divided: index === 0,
    })),
  ];
  const modeActions: SheetAction[] = modes.map((mode, index) => ({
    id: `mode-${index}`,
    label: mode.label,
    icon: <span className={cx(layerThumb, "bg-surface-muted")}>{mode.icon}</span>,
    checked: mode.on,
    onSelect: mode.onToggle,
  }));
  /** A menu's switch, as Kartlag's overlays and Visninger's modes list them. */
  const switchRow = (overlay: MapOverlay) => (
    <button
      type="button"
      key={overlay.label}
      role="switch"
      aria-checked={overlay.on}
      className={layerOptionButton}
      onClick={overlay.onToggle}
    >
      <span
        className={overlay.nested ? nestedThumb : cx(layerThumb, "bg-surface-muted")}
        aria-hidden="true"
      >
        {overlay.icon}
      </span>
      {overlay.label}
      <span className="mr-1 ml-auto">
        <SwitchTrack on={overlay.on} />
      </span>
    </button>
  );
  const controls = (
    <div
      data-map-controls=""
      // On a drawer, a press here is not a swipe of it.
      data-base-ui-swipe-ignore=""
      className={cx(
        "absolute z-600 flex flex-col items-end gap-2 max-sm:gap-1.5",
        compact || draw
          ? "right-2 bottom-6 max-lg:right-2 max-sm:right-2 max-sm:bottom-6"
          : "right-4.5 bottom-10 max-lg:right-3.75 max-sm:right-3 max-sm:bottom-8",
      )}
    >
      {layersOpen && !compact && !mobile && layerShield}
      {layersOpen && !compact && !mobile && (
        <div
          // In the top layer, over the shield; placed by its button. No
          // motion: it's there as the mouse goes down. It stays open as
          // layers are chosen, so they can be compared.
          popover="manual"
          className="fixed inset-auto m-0 flex w-60 flex-col gap-0.5 overflow-visible rounded-xl border border-border bg-surface p-1.5 text-ui text-ink shadow-popover"
          ref={layerMenu}
          id="map-layer-options"
          role="group"
          aria-label={openMenu === "modes" ? "Visninger" : "Kartlag"}
          onBlur={(event) => {
            // Safari moves focus nowhere on a press, not to the pressed
            // option; presses outside land on the shield.
            if (
              event.relatedTarget &&
              !event.currentTarget.contains(event.relatedTarget) &&
              event.relatedTarget !== layerButton.current &&
              event.relatedTarget !== modeButton.current
            )
              setLayersOpen(false);
          }}
        >
          <span
            aria-hidden="true"
            className="px-2.5 pt-1.5 pb-1 text-body leading-5 font-semibold text-ink"
          >
            {openMenu === "modes" ? "Visninger" : "Kartlag"}
          </span>
          {openMenu === "modes" && modes.map(switchRow)}
          {openMenu === "layers" && layerOptions.map(({ value, label, swatch }) => (
            <button
              type="button"
              key={value}
              className={layerOptionButton}
              aria-pressed={layer === value}
              // The menu stays open, so layers can be compared.
              onClick={() => setLayer(value)}
            >
              <span className={cx(layerThumb, "bg-surface", swatch)} aria-hidden="true" />
              {label}
              <Radio chosen={layer === value} className="mr-1 ml-auto" />
            </button>
          ))}
          {openMenu === "layers" && overlays.length > 0 && (
            <>
              <hr className="-mx-1.5 my-1.5 border-border" />
              {overlays.map(switchRow)}
            </>
          )}
        </div>
      )}
      {layersOpen && !compact && mobile && (
        <ActionSheet
          label={openMenu === "modes" ? "Visninger" : "Kartlag"}
          title={openMenu === "modes" ? "Visninger" : "Kartlag"}
          actions={openMenu === "modes" ? modeActions : layerActions}
          onClose={() => setLayersOpen(false)}
        />
      )}
      <div className={mapControls} data-map-control-box="">
        {modes.length > 0 && !compact && (
          <>
            <button
              ref={modeButton}
              type="button"
              // As Kartlag: the menu opening is the response; the reach
              // takes in the hairline below.
              className={cx(
                mapControlButton,
                "after:-bottom-[7px]",
                !mobile && "aria-expanded:bg-surface-muted",
              )}
              aria-label="Visninger"
              aria-haspopup={mobile ? "dialog" : undefined}
              aria-expanded={openMenu === "modes"}
              aria-controls={openMenu === "modes" && !mobile ? "map-layer-options" : undefined}
              data-tooltip="Visninger"
              data-press=""
              onClick={() => setOpenMenu(openMenu === "modes" ? null : "modes")}
            >
              <Telescope size={20} aria-hidden="true" />
              {modes.some((mode) => mode.on) && (
                <span
                  className="absolute top-1 right-1 size-2.5 rounded-full border-2 border-surface bg-accent"
                  data-mode-on=""
                  aria-hidden="true"
                />
              )}
            </button>
            <hr className={mapControlDivider} />
          </>
        )}
        <button
          ref={layerButton}
          type="button"
          hidden={compact}
          // No press effect: the menu opening is the response. The reach
          // takes in the hairline below.
          className={cx(
            mapControlButton,
            "after:-bottom-[7px]",
            // Phones show no open state, the sheet covering the button.
            !mobile && "aria-expanded:bg-surface-muted",
          )}
          aria-label="Kartlag"
          aria-haspopup={mobile ? "dialog" : undefined}
          aria-expanded={openMenu === "layers"}
          aria-controls={openMenu === "layers" && !mobile ? "map-layer-options" : undefined}
          data-tooltip="Kartlag"
          // Opens and closes as the mouse goes down, as the other dropdowns.
          data-press=""
          onClick={() => setOpenMenu(openMenu === "layers" ? null : "layers")}
        >
          <Layers size={20} aria-hidden="true" />
          {overlays.some((overlay) => overlay.on && !overlay.quiet) && (
            <span
              className="absolute top-1 right-1 size-2.5 rounded-full border-2 border-surface bg-accent"
              data-overlay-on=""
              aria-hidden="true"
            />
          )}
        </button>
        {/* Touch zooms with two fingers: there, only Kartlag shows. */}
        {!compact && <hr className={cx(mapControlDivider, "pointer-coarse:hidden")} />}
        <button
          type="button"
          // Under the hairline, its reach takes in the gap above.
          className={cx(mapControlButton, !compact && "after:-top-1.5 pointer-coarse:hidden")}
          aria-label="Zoom inn"
          data-tooltip="Zoom inn"
          onClick={() => {
            handlers.current.onUserMove?.();
            mapRef.current?.zoomIn();
          }}
        >
          <Plus size={20} aria-hidden="true" />
        </button>
        <button
          type="button"
          className={cx(mapControlButton, !compact && "pointer-coarse:hidden")}
          aria-label="Zoom ut"
          data-tooltip="Zoom ut"
          onClick={() => {
            handlers.current.onUserMove?.();
            mapRef.current?.zoomOut();
          }}
        >
          <Minus size={20} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
  // Opposite the controls, just above the drawer: in line with them at the
  // side, 8px clear of the drawer.
  const credits = (
    <div
      className="absolute bottom-0 left-1 z-600"
      data-map-credits=""
      // On a drawer, a press here is not a swipe of it.
      data-base-ui-swipe-ignore=""
    >
      {/* Its 40px reaches 44px. */}
      <button
        type="button"
        className="relative grid size-10 place-items-center text-muted after:absolute after:-inset-0.5 hover:text-ink"
        aria-label="Kartkilder"
        data-tooltip="Kartkilder"
        aria-expanded={creditsOpen}
        aria-controls={creditsOpen ? "map-credits" : undefined}
        onClick={() => setCreditsOpen(!creditsOpen)}
      >
        <span className="grid size-6 place-items-center rounded-full bg-surface/80">
          <Info size={16} aria-hidden="true" />
        </span>
      </button>
      {creditsOpen && (
        <p
          id="map-credits"
          // Short of the controls; narrow phones wrap it.
          className="absolute top-1/2 left-full -translate-y-1/2 rounded-sm bg-surface/80 px-1.5 py-0.5 text-[9px] leading-tight w-max max-w-[calc(100vw-7.5rem)] text-muted [&_a]:text-muted"
          dangerouslySetInnerHTML={{
            __html:
              (layer === "osm" ? osmAttribution : mapAttribution) +
              (transitOn ? ` · ${enturCredit}` : ""),
          }}
        />
      )}
    </div>
  );
  return (
    <div
      // Leaflet's pane z-indices stay inside, below the page's own layers.
      className="relative isolate h-full w-full overflow-hidden bg-surface-muted"
      data-project-map=""
      data-selection={!draw && (selectedId || selectedGroup.length) ? "" : undefined}
      data-osm-selection={!draw && osm?.selectedId ? "" : undefined}
      data-transit={transitOn ? "" : undefined}
      data-draw-picked-points={draw && pickedPoints.length ? "" : undefined}
      data-drawing={draw ? "true" : undefined}
      data-map-style={layer}
      data-credits={docked ? "docked" : undefined}
      data-base-tone={darkBase ? "dark" : "light"}
    >
      <div
        ref={container}
        className={cx(
          "absolute inset-0 h-full w-full bg-surface-muted! font-sans!",
          draw && "cursor-crosshair!",
        )}
        role="region"
        aria-label={draw ? "Tegn prosjektområdet på kartet" : "Prosjektkart"}
      />
      {legend && !compact && !draw && (
        <MapLegend offset={legendOffset} uncertain={legendUncertain} speeds={legendSpeeds} tone={baseTone} />
      )}
      {controlsContainer === undefined
        ? !hideControls && controls
        : controlsContainer &&
          createPortal(
            <>
              {controls}
              {credits}
            </>,
            controlsContainer,
          )}
      {mapMessage && (
        <div
          className="absolute top-18.75 left-1/2 z-650 flex w-max max-w-[85%] -translate-x-1/2 items-center gap-2.5 rounded-md border border-border bg-surface px-3.5 py-3 text-xs shadow-popover max-sm:top-16 max-sm:max-w-[calc(100%-28px)]"
          role="status"
        >
          {mapMessage}
          <button
            type="button"
            className={cx(iconButton, "-my-2 -mr-2")}
            aria-label="Lukk kartmelding"
            data-tooltip="Lukk kartmelding"
            onClick={() => setMapMessage("")}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      )}
      {vehiclesLoading && !mapMessage && (
        <div
          className="pointer-events-none absolute top-18.75 left-1/2 z-650 flex -translate-x-1/2 animate-backdrop-in items-center gap-2 rounded-full border border-border bg-surface py-1.5 pr-3 pl-2.5 text-xs text-muted shadow-popover max-sm:top-16"
          role="status"
          data-vehicles-loading=""
        >
          <LoaderCircle
            className="animate-spin"
            size={14}
            aria-hidden="true"
          />
          Henter kjøretøy …
        </div>
      )}
      {!ready && (
        <div
          className="absolute inset-0 z-700 flex flex-col items-center justify-center gap-3.75 bg-surface-muted text-xs text-ink"
          role="status"
          aria-live="polite"
        >
          <Building2
            className="animate-pulse motion-reduce:animate-none"
            size={24}
            aria-hidden="true"
          />
          <span>Laster kartet …</span>
        </div>
      )}
    </div>
  );
}
