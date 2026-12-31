"use client";
/*
 * React Compiler's own checks, off for this file: until Dec 31 2026 its lint
 * crashed on the explorer and told nothing ("Unexpected hoisted function").
 * What it tells since is of how the whole is written (functions called above
 * where they're declared, refs that handlers write), which the compiler asks
 * for; it leaves this file as it is (scripts/first-load.mjs).
 */
/* eslint-disable react-hooks/immutability, react-hooks/preserve-manual-memoization, react-hooks/refs */

import {
  type ComponentProps,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  Fragment,
  type ReactNode,
  type RefObject,
  memo,
  startTransition,
  Suspense,
  useCallback,
  useDeferredValue,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { flushSync } from "react-dom";
import dynamic from "next/dynamic";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowDownUp,
  Bell,
  BookOpen,
  Bookmark,
  CalendarClock,
  Construction,
  GalleryVertical,
  ShieldCheck,
  LayoutList,
  List as ListIcon,
  Map as MapIcon,
  MapPin,
  Moon,
  PanelLeft,
  PanelLeftClose,
  Plus,
  Search,
  Road,
  SearchX,
  Settings,
  Shapes,
  SlidersHorizontal,
  TramFront,
  Undo2,
  User,
  X,
} from "lucide-react";
import {
  hasPhoto,
  projectPhotos,
  blankProject,
  type Bounds,
  type Category,
  type ListProject,
  type Point,
  type Project,
  norwayBounds,
  projectInBounds,
  statusOrder,
  type Status,
  projectHref,
} from "../lib/data";
import {
  defaultDensity,
  defaultSort,
  defaultStatus,
  parseExploreState,
  parseView,
  sameValues,
  sortOptions,
  storeCollapsed,
  storedCollapsed,
  storeDensity,
  storedDensity,
  storedLegend,
  storedProjectsHidden,
  storeLegend,
  storeProjectsHidden,
  subscribeCollapsed,
  subscribeDensity,
  subscribeLegend,
  subscribeProjectsHidden,
  type ListDensity,
  type MapView,
} from "../lib/explore-state";
import { afterMap, dataIn } from "../lib/page-data";
import { askAhead } from "./gl-map/ahead";
import type { MapApi, MapContextMenuAt, MapViewChange, TransitPick } from "./map-api";
import {
  extentPoints,
  findPlace,
  mainCities,
  placeExtent,
  placeInView,
  byPlaceName,
  places,
  placesAt,
} from "../lib/places";
import { apiRequest, errorMessage } from "../lib/api-client";
import { profileHref } from "../lib/profiles";
import { useAuth } from "./auth-provider";
import { useCommunity, usePrefetchProject } from "./community-provider";
import { AccountMenu, AlertsPopover, barsAtOnce, barsPart, ModeratorMenu, PanelResizer, SettingsMenu, TimeTravelBar } from "./bars-part";
import { BrandMark } from "./brand-mark";
import ProfileAvatar from "./profile-avatar";
import ChoiceSelect, { type ChoicePicture, choiceMenuPart } from "./choice-select";
import {
  CategoryFilter,
  FilterGroup,
  FilterPopover,
  FilterSheet,
  filterPart,
  StatusFilter,
} from "./filter-part";
import { useOsmModeStored, useOsmReview } from "./osm-review";
import { isTransitProject } from "../lib/transit-routes";
import { useTransit } from "./use-transit";
import { useProjectTracks } from "./use-project-tracks";
import { type StreetPick, useStreets, useStreetsWith } from "./use-streets";
import { metresApart } from "../lib/mercator";
import { chooseStreet, onStreetChosen, streetChoice, streetChoiceIn, streetChoiceParams, useOpenStreet } from "../lib/street-view";
import ProjectCard, { type CardTarget } from "./project-card";
import { useListMotion } from "./use-list-motion";
import { useUnread } from "./unread-provider";
import EmptyState, { EmptyAction, LoadingState } from "./empty-state";
import type { SheetAction } from "./action-sheet";
import { notify } from "./toast";
import {
  Drawer,
  DrawerContent,
  DrawerTitle,
  DrawerDescription,
  DrawerVirtualKeyboardProvider,
  SheetLayer,
  drawerPart,
  drawersAtOnce,
  PanelDrawer,
  DockBlur,
  FoldAway,
  SearchDrawer,
  type DrawerMotion,
  type DrawerSnapPoint,
} from "./drawer-part";
import { drawerMotion, headerPoint } from "./drawer-follow";
import {
  CoveredLayer,
  DrawerGrip,
  gripStrip,
  gripTarget,
  mobileDrawerClasses,
  readingDrawer,
  Panel,
  PanelHeader,
} from "./panel";
import { takeLoginIntent } from "../lib/login-intent";
import { fold, searchIndex, searchNames, searchOptionId, searchProjects } from "../lib/search";
import { reloadForCode } from "../lib/page-errors";
import { farPlaceNote, type FarPlace } from "../lib/far-places";
import type { SearchOption } from "./search-results";
import { framePoints, sectionsOf } from "../lib/programmes";
import { highlightProjectEvent, openProjectEvent, type OpenProjectDetail } from "../lib/project-overlay";
import { useProjectList } from "./use-project-list";
import { useRevealed } from "./revealed";
import { type SectionLayer, usePanelLayers, type Layer } from "./use-panel-layers";
import {
  defaultSidebarWidth,
  panelWidth,
  sidebarInset,
} from "./use-sidebar-mode";
import { useUrlSync } from "./use-url-sync";
import type { OpenDataFilters } from "../lib/open-data";
import { useTimeTravel } from "./use-time-travel";
import { isOpening } from "../lib/time-travel";
import { replaceUrl, whenNextSettled } from "../lib/explore-history";
import {
  isExplorerPath,
  mapPath,
  pathSegments,
  routeParam,
  routeProjectId,
} from "../lib/explore-route";
import {
  categoriesPath,
  developersPath,
  type Entry,
  entryHeadline,
  type EntryName,
  entryNames,
  entryOfPath,
  figuresPath,
  gathers,
  placesPath,
  plansPath,
  readEntry,
} from "../lib/entries";
import { placeHref } from "../lib/landing";
import {
  ReadingContext,
  readingDrawn,
  readingLabel,
  readingRows,
  readingStored,
  scrollPageByKey,
  scrollPageByWheel,
  storeReading,
} from "./reading-mode";
import { lazyPart, loadsAhead } from "./lazy-part";
import { transitPart, vehiclesPart } from "./map-parts";
import { cx } from "../lib/cn";
import { focusInPlace } from "../lib/focus-in-place";
import { steady } from "./steady";
import { mobileQuery, setInstantMotion, useMediaQuery } from "../lib/media";
import { openProfileEvent } from "../lib/profile-overlay";
import { overlaysOpen, type SidebarMode } from "./sidebar-panel";
import { useTrail, type From } from "./use-trail";
import { DrawSurface, DrawSurfaceProvider } from "./draw-surface";
import WelcomeRow from "./welcome-row";
import {
  EdgeBlur,
  edgeReach,
  floatingHeader,
  setEdgeIn,
  setOverBlur,
  sheetEdgeCorners,
  useFloatingHeader,
} from "./edge-blur";
import StatusKey from "./status-key";
import { preloadPanelImage } from "./panel-image";
import { toggleTheme, useTheme } from "./theme-toggle";
import {
  keyboardFocused,
  countBadge,
  cellWash,
  keyHint,
  cellWashHeld,
  cellWashLabel,
  mapTile,
  tileCell,
  dockButton,
  dockFieldFill,
  dockFieldFrame,
  dockFieldPress,
  dockWord,
  sheetCaret,
  bareChoice,
  washChoice,
  filledButton,
  primaryTone,
  iconChoiceCell,
  underHeader,
  unselectable,
  textLink,
  quietAction,
} from "../lib/ui";
import { useDocumentTitle } from "./use-document-title";

const densityOptions = [
  { value: "compact", label: "Kompakt", Icon: LayoutList },
  { value: "expanded", label: "Utvidet", Icon: GalleryVertical },
] as const;

// Phones: the views as rows of the settings' drawer, the one shown marked.
const densityRows = (density: ListDensity): SheetAction[] =>
  densityOptions.map(({ value, label, Icon }, index) => ({
    id: `view-${value}`,
    heading: index === 0 ? "Prosjektlisten" : undefined,
    label,
    icon: <Icon size={20} aria-hidden="true" />,
    selected: density === value,
    onSelect: () => storeDensity(value),
  }));

/** Where in a project to open: an update, a comment, or a section. */
type PostTarget = {
  /** Opens in edit mode, as from Ettersyn's "Rediger". */
  edit?: boolean;
  /** Edit mode filled with an agent's research, from Forslag. */
  research?: ComponentProps<typeof import("./project-post")["default"]>["initialResearch"];
  updateId?: string;
  commentId?: string;
  section?: "discussion" | "updates";
};
// A project opened over the map rests at this height, the map above it, and
// so does the list as the page opens (`explorerDrawerClasses` places it
// there for the server's HTML).
/** An entry opened in this tab, for the search to offer again. */
type RecentEntry = { path: string; label: string; kind: string };
const recentKey = "planfri-sist-apnet";
const recentNotes: Record<string, string> = {
  developer: "Utvikler",
  plan: "Plan",
  category: "Kategori",
  place: "Sted",
};
let recent: RecentEntry[] | null = null;
const recentListeners = new Set<() => void>();
const noRecentList: RecentEntry[] = [];
/** None on the server, and while hydrating what it rendered. */
const noRecent = () => noRecentList;
function readRecent(): RecentEntry[] {
  if (recent) return recent;
  try {
    const kept = JSON.parse(sessionStorage.getItem(recentKey) ?? "[]");
    recent = Array.isArray(kept) ? kept.filter((item) => typeof item?.path === "string").slice(0, 4) : [];
  } catch {
    recent = [];
  }
  // None is the server's none, so hydrating doesn't render the explorer again.
  if (!recent.length) recent = noRecentList;
  return recent;
}
function subscribeRecent(listener: () => void) {
  recentListeners.add(listener);
  return () => {
    recentListeners.delete(listener);
  };
}
/** An entry opened: first among the recent, kept for the tab. */
function recordRecent(item: RecentEntry) {
  const list = readRecent();
  if (list[0]?.path === item.path && list[0].label === item.label) return;
  recent = [item, ...list.filter((other) => other.path !== item.path)].slice(0, 4);
  try {
    sessionStorage.setItem(recentKey, JSON.stringify(recent));
  } catch {
    // Private windows and blocked storage: kept for this page alone.
  }
  for (const listener of recentListeners) listener();
}

/**
 * Runs once the frame being drawn now is on screen: what opens paints
 * first, and the map's work (a fit, its marks) comes after it.
 */
const afterPaint = (run: () => void) => requestAnimationFrame(() => setTimeout(run));

const middleSnapPoint = 0.58;
// The compact drawer is its dock alone (the search, settings, the account),
// floating 8px clear of the screen's bottom as the sheet does below full
// height: the grip's room (18px, its edge in it), the field (40px) and 8px
// under it. What it lists has faded out over the dock (`FoldAway`).
const compactSnapPoint = "74px";
/**
 * The window's height, kept from its last resize. Chrome lays the page out
 * to answer `innerHeight`, and the drawer's motion asks on every write to
 * its style: the fold a pan starts held up the pan's first frame.
 */
let windowHeight = 0;
function viewHeight() {
  if (!windowHeight) {
    windowHeight = window.innerHeight;
    window.addEventListener("resize", () => {
      windowHeight = window.innerHeight;
    });
  }
  return windowHeight;
}
/** The map a project at the middle height covers. */
const middleMapInset = () => Math.round(viewHeight() * middleSnapPoint);
/** How far from the sheet's or the panel's edge a street picked lies in sight, in pixels. */
const clearOfPanel = 40;
/** The map the drawer covers at its compact height. */
const compactMapInset = Number.parseInt(compactSnapPoint);
/**
 * What of the map's bottom the list covers at a height, for framing: at the
 * full height the map is out of sight, and counted as under the compact one.
 */
const listMapInset = (point: DrawerSnapPoint | null) =>
  point === middleSnapPoint ? middleMapInset() : compactMapInset;
// The list folds down to its filters, rests at the middle height with the
// map above it, or takes the whole screen.
const drawerSnapPoints: DrawerSnapPoint[] = [
  compactSnapPoint,
  middleSnapPoint,
  1,
];
// How long the full list takes to come down to meet a project; the drawers'
// own 450ms otherwise.
const meetTime = 340;
// Every panel, wherever it was opened from, folds down to its header, out of
// the map's way: by a swipe down from the middle, or as the map is moved. A
// swipe down from there closes it, as does a fling from the middle. One
// that's written in (a project edited or new, settings) has no middle
// height: its fields and the dock that saves them want all of it.
const panelSnapPoints: DrawerSnapPoint[] = [headerPoint, middleSnapPoint, 1];
const writtenSnapPoints: DrawerSnapPoint[] = [headerPoint, 1];
/**
 * A vehicle's sheet, which holds a header and two lines: all of it, or, out of
 * the map's way as the map is moved or it's swiped down, its header, over
 * the folded list.
 */
const vehicleSnapPoint = "123px";
const vehicleSnapPoints: DrawerSnapPoint[] = [headerPoint, vehicleSnapPoint];
/** The map it covers. */
const vehicleMapInset = Number.parseInt(vehicleSnapPoint) + 8;
/** The list down to its head, or a panel to its header. */
const isFolded = (point: DrawerSnapPoint | null) => point === compactSnapPoint || point === headerPoint;
/**
 * What the search finds places by, in "Sted"'s order: the main cities, then
 * the rest A–Å, those without projects too (the map goes there, the list
 * showing what's near). Put in order once, as the search is first typed in.
 */
let placeNames: string[] | undefined;
const namesOfPlaces = () =>
  (placeNames ??= [
    "Nær meg",
    "Norge",
    ...mainCities,
    ...places
      .map(({ name }) => name)
      .filter((name) => !mainCities.includes(name))
      .sort(byPlaceName),
  ]);
/** The place menu's first option, zoomed in: the place the map is in. */
const herePlaceValue = "\u0000here";
/** The search's "Nær meg": the map round where one is. */
const nearMeValue = "\u0000near";
/** How far round one's position "Nær meg" frames, in km. */
const nearMeReach = 10;
/** On a phone, whose map is narrower: close enough for the view to name the place, and the list to be of it. */
const nearMeReachPhone = 4.5;
/** Pressed again there: the streets one is in. */
const closeToMeReach = 1.5;

/**
 * Whether the view shows less than all of a place ("" for Norway), so
 * framing it again would zoom out. A little slack for the framing's own
 * rounding and padding.
 */
function zoomedIntoPlace(name: string, view: Bounds) {
  const extent = placeExtent(name);
  const [[south, west], [north, east]] = extent
    ? extentPoints(extent)
    : norwayBounds;
  const lat = (north - south) * 0.05;
  const lng = (east - west) * 0.05;
  return (
    south + lat < view.south ||
    north - lat > view.north ||
    west + lng < view.west ||
    east - lng > view.east
  );
}

/** Whether a linked place is all of Norway: `?sted=Norge`. */
const isNorway = (name: string | undefined) => name?.trim().toLocaleLowerCase("nb") === "norge";

/** An open panel's drawer, the last one in while another project's leaves. */
const drawerOf = (layer: Layer) =>
  [
    ...document.querySelectorAll<HTMLElement>(
      `[data-panel-drawer="${layer}"]:not([data-ending-style])`,
    ),
  ].at(-1);

/** How much of a panel's drawer shows where it rests, in pixels. */
function drawerInset(layer: Layer) {
  const drawer = drawerOf(layer);
  return drawer ? drawer.offsetHeight - drawerMotion(drawer).offset : compactMapInset;
}
// The map controls ride a drawer's top edge, 14px clear of its border.
// They fade out midway up a swipe (`coverControls`), on a layer of their own
// from the start: made for the fade, it held up that frame of the swipe.
const controlsSlotClasses = cx(
  "absolute inset-x-0 bottom-full h-0 will-change-[opacity]",
  "transition-[opacity,visibility] duration-150 motion-reduce:transition-none",
  "data-covered:invisible data-covered:opacity-0",
  "[&_[data-map-controls]]:bottom-[15px]!",
);
/** What the map shows of its streets now, as that's changed. */
const sayStreets = (planned: boolean) => notify(planned ? "Viser planlagte gater" : "Viser gatene slik de er i dag", { info: true });
/** Hides the map controls in a slot while its drawer would cover them. */
const rowKey = (project: ListProject) => project.id;

/**
 * The list's rows, moving from one set to the next as the filters or the
 * place change (see `useListMotion`). The rows it shows are its own state,
 * so each swap redraws the rows alone, not the whole explorer.
 */
function ListRows({
  items,
  scroller,
  renderCard,
  rowHeight,
  total,
  empty,
}: {
  items: ListProject[];
  /** How many there will be, until they're all in. */
  total: number | undefined;
  scroller: RefObject<HTMLElement | null>;
  /** About what a card takes, for those not drawn yet (see `useRevealed`). */
  rowHeight: number;
  /** With the row's place in its list. */
  renderCard: (project: ListProject, index: number) => ReactNode;
  /** Shown once the last rows are gone. */
  empty: ReactNode;
}) {
  const rows = useListMotion(items, rowKey, scroller, "data-card-id");
  // The rows come a moment after the items: until then, room for all of those.
  const { shown, rest } = useRevealed(rows, rowHeight, Math.max(total ?? 0, items.length, rows.length));
  // The rows as elements, made again only when they or what a card shows
  // change (`renderCard` is memoized on that): the explorer renders on
  // every key typed and every panel opened, and the same elements let React
  // pass the whole list by rather than compare each row.
  const cards = useMemo(() => shown.map(renderCard), [shown, renderCard]);
  return (
    <>
      {/* Kept when empty, so rows filtered out can fade in it. */}
      <ol className="relative" data-list-motion="" data-sheet-rules="">
        {cards}
      </ol>
      {rest}
      {rows.length === 0 && empty}
    </>
  );
}

/** Cards hovered within this of each other, in ms, are passed over, not looked at. */
const hoverRun = 100;

/** What the map controls take over a drawer: their buttons, and room about them. */
const controlsRoom = 132;
function coverControls(slot: HTMLElement | null, motion: DrawerMotion) {
  if (!slot) return;
  const covered =
    motion.visible > viewHeight() * middleSnapPoint + 2 ||
    // A short window: over the drawer they'd reach past the screen's top.
    viewHeight() - motion.visible < controlsRoom;
  if (covered === slot.hasAttribute("data-covered")) return;
  // A snap up hides them at once, where the drawer would have slid over
  // them; a snap down shows them as it arrives. A drag fades them.
  slot.style.transitionDuration = covered && !motion.swiping ? "0ms" : "150ms";
  // Not before it is there: come into a sheet on its way, they stand a hair off until it settles.
  slot.style.transitionDelay = covered || motion.swiping ? "0ms" : "340ms";
  slot.toggleAttribute("data-covered", covered);
}
/** A drawer's slot for the map controls, once it's drawn: heard of by the map alone (`MapInSlot`). */
type ControlsSlot = { current: HTMLDivElement | null; subscribe: (listener: () => void) => () => void };
const makeSlot = () => {
  const listeners = new Set<() => void>();
  const slot: ControlsSlot = {
    current: null,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const node = (element: HTMLDivElement | null) => {
    slot.current = element;
    for (const listener of listeners) listener();
  };
  return { slot, node };
};
/**
 * A drawer's slot for the map controls, which follow its motion. Its element
 * isn't the explorer's state: that rendered the whole explorer again in the
 * commit a sheet came in with, before its first frame.
 */
function useControlsSlot() {
  const [{ slot, node }] = useState(makeSlot);
  const follow = useCallback(
    (motion: DrawerMotion) => coverControls(slot.current, motion),
    [slot],
  );
  return { slot, node, follow };
}
/**
 * The search's field. What's typed is its own, and the explorer hears of it
 * as it gets to it: held there, every letter waited on a render of the whole
 * explorer before it showed. `set` counts the times the explorer has set the
 * text itself (emptied it, put it back), which the field then takes.
 */
function SearchInput({
  text,
  set,
  onType,
  empty,
  ...props
}: Omit<ComponentProps<"input">, "value" | "onChange"> & {
  text: string;
  set: number;
  onType: (text: string) => void;
  /** Under the field while there's nothing in it. */
  empty?: ReactNode;
}) {
  const [typed, setTyped] = useState(text);
  const [taken, setTaken] = useState(set);
  if (set !== taken) {
    setTaken(set);
    setTyped(text);
  }
  return (
    <>
      {!typed && empty}
      <input
        {...props}
        value={typed}
        onChange={(event) => {
          const { value } = event.target;
          setTyped(value);
          startTransition(() => onType(value));
        }}
      />
    </>
  );
}
/** Every panel's slot, by its layer, on its drawer: the map's controls stand in that of the one on top while it's over the map. */
function usePanelSlots() {
  const [slotOf] = useState(() => {
    const slots = new Map<Layer, ReturnType<typeof makeSlot>>();
    return (layer: Layer) => {
      let made = slots.get(layer);
      if (!made) slots.set(layer, (made = makeSlot()));
      return made;
    };
  });
  return slotOf;
}
/** The search's ✕: its wash a step smaller than the bar's (`cellWash`). */
const clearWash = cx(
  "inline-flex size-7 items-center justify-center",
  "group-hover/cell:bg-ink/[0.05] pointer-coarse:group-active/cell:bg-ink/[0.05]",
);
const primaryCta = filledButton(primaryTone, "min-h-11 rounded-lg px-4 text-xs");
/**
 * Marks a moderator's avatar (phones) or Forslag button (desktop) while
 * suggestions wait in the queue or projects need a look.
 */
const queueMark = "absolute size-2.75 rounded-full border-2 border-surface bg-accent";
const queueDot = cx(queueMark, "-top-0.5 -right-0.5");
/**
 * Counts a member's unseen alerts on their avatar: the one mark it carries
 * then, standing for the queue's dot too (the menu's rows tell them apart).
 */
const alertsBadge = cx(
  countBadge,
  "absolute -top-1.5 -right-2 box-content border-2 border-surface",
);
const noKeys = () => () => {};
/** The keys that open the search, at its field's end while there's nothing in it; none until it's known which this machine has. */
function SearchKey() {
  const keys = useSyncExternalStore(
    noKeys,
    () => (/Mac|iP/.test(navigator.platform) ? "⌘ K" : "Ctrl K"),
    () => null,
  );
  return (
    keys && (
      <kbd className={cx(keyHint, "mr-3 narrow:hidden")} aria-hidden="true" data-search-key="">
        {keys}
      </kbd>
    )
  );
}

/** The avatar's name: "Konto (2 nye varsler)". */
function accountLabel(alerts: number) {
  return `Konto${alerts > 0 ? ` (${alerts} ${alerts === 1 ? "nytt varsel" : "nye varsler"})` : ""}`;
}

const noProjects: ListProject[] = [];

/** The settings' mark, on the button of its menu. */
const settingsMark = (
  <span className={cellWash}>
    <Settings size={18} aria-hidden="true" />
  </span>
);

/** Beside the map, the way into the entries, at the list's end. */
const ExploreLinks = memo(function ExploreLinks({ lists }: { lists: readonly { label: string; path: string }[] }) {
  return (
    <nav aria-label="Utforsk" className="pb-1.5 text-xs leading-5 text-muted" data-list-explore="">
      Utforsk:{" "}
      {lists.map((list, index) => (
        <Fragment key={list.path}>
          {index > 0 && <span aria-hidden="true"> · </span>}
          <Link href={list.path} className={cx("text-ink-soft", textLink)}>
            {list.label.replace(/^Alle (.)/, (_, first: string) => first.toLocaleUpperCase("nb"))}
          </Link>
        </Fragment>
      ))}
    </nav>
  );
});

/**
 * Desktop: the sidebar's sheet, and each panel laid over it: a floating
 * panel over the map (the sidebar's look, positioned by its caller). Only
 * the lowest one showing casts the shadow (`sheetShadow`): stacked, theirs
 * would add up, and a panel's, raised over the account's card, would fall
 * on it.
 */
const sidebarSheet =
  "overflow-hidden rounded-[18px] border border-border bg-surface";
const sheetShadow = "shadow-panel";

// Phones: the list head's place and sort, as written, in medium and at body
// size, the place in ink: it says where the list is.
const headChoice =
  "[&_[data-slot=choice-trigger]]:text-base [&_[data-slot=choice-trigger]]:leading-6 [&_[data-slot=choice-trigger]]:font-medium";

// Desktop: the place at the end of the search's box, beside the filters:
// in ink, in the search's own type, its wash as tall as the filters'
// (`cellWash`). In the sheet's corner it keeps 8px from the edge, as from
// the top, its corners concentric with the sheet's 18px.
const placeTileClasses = cx(
  bareChoice,
  // Its own width beside the search, which takes the rest; a very long
  // name gives way at 14 characters.
  "mr-1 min-w-0 shrink-0",
  "[&_[data-slot=choice-trigger]]:h-9 [&_[data-slot=choice-trigger]]:min-h-0 [&_[data-slot=choice-trigger]]:rounded-[10px] [&_[data-slot=choice-trigger]]:px-2.5 [&_[data-slot=choice-trigger]]:text-ui [&_[data-slot=choice-trigger]]:font-normal [&_[data-slot=choice-trigger]]:text-ink",
  // Centred, a place's lowercase sits below the chevron's middle: a pixel
  // up puts its x-height level with it.
  "[&_[data-slot=choice-trigger]>span]:-translate-y-px",
  // One line, ended in "…" by the label itself, which clips instead while
  // the pill grows to a longer name (not `truncate`: it would keep the "…").
  "[&_[data-slot=choice-trigger]>span]:max-w-[14ch] [&_[data-slot=choice-trigger]>span]:whitespace-nowrap",
);

// Desktop: the list under the sheet's header (`underHeader`), its
// scrollbar starting below the quick filters at its top, as far down as
// the line reaches past the header: 36px, 4px up into it, 6px under.
const listUnderHeaderAndChips =
  "pt-(--header-height) scroll-pt-(--header-height) [&::-webkit-scrollbar-track]:mt-[calc(var(--header-height)+38px)]";

// Desktop: the sort at the end of the quick filters' row, named by its
// order, its wash's edge in line with the place's over it.
const rowSortClasses = washChoice;

// Phones: the place, in the head's type and in ink, a touch target's height.
const inlineChoiceClasses = cx(
  bareChoice,
  "min-w-0 shrink",
  headChoice,
  "[&_[data-slot=choice-trigger]]:min-h-11 [&_[data-slot=choice-trigger]]:px-2 [&_[data-slot=choice-trigger]]:text-ink [&_[data-slot=choice-option]]:min-h-11",
);
// Panels open in drawers of their own over it (see panel.tsx); it stays
// where it is under them, only dimmed, 8px of it showing over them at full
// height.
const listDrawer = cx(
  "data-panel-open:brightness-95",
  "[--drawer-content-max-height:calc(100dvh_-_14px_-_env(safe-area-inset-top))]!",
  // As the page opens, at the middle height (`middleSnapPoint`): its
  // height, 14px short of the screen's, less the 58% that shows. The
  // server renders it there; see `useMeasured` in drawer.tsx.
  "data-unmeasured:[--drawer-initial-offset:calc(42dvh_-_14px_-_env(safe-area-inset-top))]",
);

// Sized to the snap point the drawer rests at, so the list's end shows in
// it; see `restOffset` on DrawerContent. Never shorter than its head
// (52px) and the room under it.
const mobileDrawerInnerClasses = [
  "min-h-[57px] flex-none overflow-hidden",
  "h-[calc(100%_-_var(--drawer-rest-offset)_-_var(--sheet-gap,0px))]",
  "pb-[env(safe-area-inset-bottom)]",
].join(" ");
/** As the page opens, for the offset it opens at. */
const mobileDrawerOpensAt =
  "in-data-unmeasured:[--drawer-rest-offset:calc(42dvh_-_14px_-_env(safe-area-inset-top))]";

// Panels closed at first paint load apart, after the page is up (see
// `usePreloadPanels`), or at once when the URL opens one: server-rendered,
// a panel's code comes with the page.
const AccountPanel = dynamic(() => import("./account-panel"));
const SignOutPrompt = dynamic(() => import("./sign-out-prompt"));
const SettingsDialog = dynamic(() => import("./settings-dialog"));
const ProjectEditor = dynamic(() => import("./project-editor"));
const SavedProjects = dynamic(() => import("./saved-projects"));
const DataDownload = dynamic(() => import("./data-download"));
// The settings' sheet, on phones.
const ActionSheet = dynamic(() => import("./action-sheet"));
// The transit network's bar, while it's brought forward, and what a year
// gone by built of it.
const TransitBar = dynamic(() => import("./transit-bar").then((m) => m.TransitBar));
const YearNetwork = dynamic(() => import("./year-network"));
const AlertList = dynamic(() => import("./alert-list"));
const ProfileOverlay = dynamic(() => import("./profile-overlay"));
const SuggestionList = dynamic(() => import("./suggestion-list"));
// Moderators' list of members.
const UserList = dynamic(() => import("./user-list"));
// The map's own menu: ahead while the page is idle, or at its first right
// click.
const mapMenuPart = lazyPart(() => import("./map-context-menu"));
const MapContextMenu = steady(mapMenuPart.component((menu) => menu.default));
// Moderators' OSM mode, only while it is on.
const OsmPanel = dynamic(() => import("./osm-panel").then((m) => m.OsmPanel));
// A transit station's departures, or a stretch of line's frequencies, once
// the layer is on.
const TransitPanel = dynamic(() => import("./transit-panel").then((m) => m.TransitPanel));
const SectionTrains = dynamic(() => import("./transit-panel").then((m) => m.SectionTrains));
// The cross-section of a street picked on the map.
const StreetPanel = dynamic(() => import("./street-panel"));
// An open project: its code (with the discussion, relations and the
// editor's state) loads ahead while the page is idle (`panelModules`), or
// with the page when the URL opens one: the server preloads it, and this
// module waits for it, so the page hydrates the project the server
// rendered in place.
const postPart = lazyPart(() => import("./project-post"));
if (typeof window !== "undefined" && window.location.pathname.startsWith("/prosjekt/"))
  await postPart.load().catch(() => {});
/** Opened before its code has loaded: its sheet, waiting. */
const postLoading = (
  <div className="flex min-h-0 flex-1 flex-col">
    <LoadingState className="flex-1 py-10">Henter prosjektet …</LoadingState>
  </div>
);
const ProjectPost = postPart.component((post) => post.default, postLoading);
// Entries and Lesemodus: loaded with the page on an entry's address or in
// Lesemodus, as the server draws them there (and preloads them), ahead
// while the page is idle otherwise, or as one opens.
const entryParts = lazyPart(() => import("./entry-parts"));
const EntryPanel = entryParts.component((parts) => parts.EntryPanel);
const WikiIndex = entryParts.component((parts) => parts.WikiIndex);
const ProjectTimelines = entryParts.component((parts) => parts.ProjectTimelines);
if (
  typeof window !== "undefined" &&
  (entryOfPath(window.location.pathname) || readingStored() || readingDrawn())
)
  await entryParts.load().catch(() => {});
// Phones' drawers, drawn by the server for a phone (see drawer-part.tsx).
if (typeof window !== "undefined" && drawersAtOnce())
  await drawerPart.load().catch(() => {});
// The bars, menus and rail about the map and the list, where the server drew
// them (see bars-part.tsx).
if (typeof window !== "undefined" && barsAtOnce())
  await barsPart.load().catch(() => {});
// What the search finds, never there at first paint: loaded as the search
// opens, if not ahead while the page is idle.
const searchPart = lazyPart(() => import("./search-results"));
const SearchResults = steady(searchPart.component((search) => search.default));
const placePicturePart = lazyPart(() => import("./place-picture"));
const PlacePicture = placePicturePart.component((picture) => picture.default);
const panelModules: (() => Promise<unknown>)[] = [
  placePicturePart.load,
  choiceMenuPart.load,
  ActionSheet.load,
  () => import("./menu").then(({ popupPart }) => popupPart.load()),
  filterPart.load,
  postPart.load,
  searchPart.load,
  entryParts.load,
  TransitBar.load,
  // On phones, the time rail's.
  barsPart.load,
  mapMenuPart.load,
  () => import("./project-fields"),
  SavedProjects.load,
  AlertList.load,
  ProfileOverlay.load,
  AccountPanel.load,
  () => import("./account-settings"),
  SettingsDialog.load,
  SignOutPrompt.load,
  ProjectEditor.load,
  SuggestionList.load,
  DataDownload.load,
  transitPart.load,
  vehiclesPart.load,
];
/** What the search reads, for the projects there are: made after the panels' code. */
let searchAhead: (() => unknown)[] = [];
let panelsPreloaded = false;
/**
 * Has the browser fetch the everyday panels' code, and compile it off the
 * page's thread (`ahead` in server/production.ts): run one at a time as the
 * page is idle, below, each otherwise waited for a round trip of its own.
 * In a few turns, and none for a second after a press: what that asks for
 * shares the line with one turn at most. Asked for all at once, a menu
 * pressed meanwhile came up on a phone as the last of them was in.
 */
async function fetchCode() {
  const turns: string[][] = JSON.parse(document.getElementById("page-ahead")?.textContent ?? "[]");
  let pressedAt = -Infinity;
  const press = () => void (pressedAt = performance.now());
  window.addEventListener("pointerdown", press, { passive: true, capture: true });
  for (const files of turns) {
    for (let rest; (rest = pressedAt + 1000 - performance.now()) > 0; ) await new Promise((resolve) => setTimeout(resolve, rest));
    await Promise.all(
      files.map((href) => {
        const link = document.createElement("link");
        // Not at low priority: a press on what it's for couldn't raise it,
        // and waited behind all the map goes on to read.
        link.rel = "modulepreload";
        link.href = href;
        return new Promise<void>((resolve) => {
          link.onload = link.onerror = () => resolve();
          // A browser that doesn't know them says neither.
          setTimeout(resolve, 5000);
          document.head.append(link);
        });
      }),
    );
  }
  window.removeEventListener("pointerdown", press, { capture: true });
}
/**
 * Loads the panels' and popups' code: fetched together once the map is up,
 * then run one at a time when the browser is idle, so opening one later
 * doesn't wait on it and the first paint doesn't wait on them; or one at a
 * time from the first input. Not with Data Saver on.
 */
function usePreloadPanels() {
  useEffect(() => {
    if (panelsPreloaded) return;
    panelsPreloaded = true;
    // Data Saver asks for nothing ahead: each loads as it opens.
    const connection = (navigator as { connection?: { saveData?: boolean } }).connection;
    if (connection?.saveData) return;
    const idle = (run: () => void) =>
      "requestIdleCallback" in window
        ? requestIdleCallback(run, { timeout: 2000 })
        : setTimeout(run, 50);
    // Those of the parts that say so themselves come once they're in.
    const queue: (() => Promise<unknown>)[] = [...panelModules, async () => searchAhead[0]?.(), async () => searchAhead[1]?.(), async () => queue.push(...loadsAhead)];
    // Not while the map is in hand, nor as it slides to a stop, nor while
    // anything scrolls or zooms: a file read between two frames of a drag
    // held the next one up.
    let inHand = false;
    let movedAt = -Infinity;
    const onHand = (event: Event) => {
      if (event.type === "pointerdown") inHand = event.target instanceof Element && event.target.closest("[data-map-view]") !== null;
      else if (event.type === "wheel" || event.type === "scroll") movedAt = performance.now();
      else if (inHand) {
        inHand = false;
        movedAt = performance.now();
      }
    };
    const hands = ["pointerdown", "pointerup", "pointercancel", "wheel", "scroll"] as const;
    for (const type of hands) window.addEventListener(type, onHand, { passive: true, capture: true });
    const next = () => {
      if (!queue.length) {
        for (const type of hands) window.removeEventListener(type, onHand, { capture: true });
        // The specs' sign that all of it is in.
        document.documentElement.setAttribute("data-code-ahead", "");
        return;
      }
      idle(() => {
        if (inHand || performance.now() - movedAt < 800) return void setTimeout(next, 400);
        void queue.shift()!()
          .catch(() => {})
          .then(next);
      });
    };
    // Or at once on the first input, which may be on its way to a panel.
    const intents = ["pointermove", "pointerdown", "keydown"] as const;
    let started = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const begin = () => {
      if (started) return;
      started = true;
      clearTimeout(timer);
      for (const type of intents) window.removeEventListener(type, begin);
      next();
    };
    const start = () => void fetchCode().then(() => (timer = setTimeout(begin, 500)));
    for (const type of intents)
      window.addEventListener(type, begin, { passive: true });
    const loaded =
      document.readyState === "complete"
        ? Promise.resolve()
        : new Promise((resolve) =>
            window.addEventListener("load", resolve, { once: true }),
          );
    // Lesemodus has no map to wait for, and every press opens a panel:
    // they load as soon as the page has.
    if (readingStored()) {
      void loaded.then(begin);
      return;
    }
    // Asked for as the map was made, before it had drawn, they had a slow
    // phone's come up 0.5 s later.
    void Promise.all([loaded, afterMap()]).then(start);
  }, []);
}
// The map only renders once the page has hydrated; its code is fetched
// meanwhile, as soon as this module runs in the browser, so it's ready then.
const ProjectMap = dynamic(() => import("./map-shell"), { ssr: false, loading: MapLoading });
const loadMap = () => void ProjectMap.load().catch(() => {});
// Not in Lesemodus, which doesn't show it: it loads once the map is asked
// for. Lesemodus is instant from its first render (see `setInstantMotion`).
if (typeof window !== "undefined") {
  if (readingStored()) setInstantMotion(true);
  else {
    // On phones the page's head has asked for its code, which runs once the
    // page is live: before, it stood in its way.
    if (drawersAtOnce()) void dataIn.then(loadMap);
    else loadMap();
    // What the map draws with, once the page's own data is in.
    void dataIn.then(askAhead);
  }
}
function MapLoading() {
  return (
    // On phones its words stand above the list's sheet, where they're seen.
    <div
      className="absolute inset-0 z-[600] flex flex-col items-center justify-center gap-[15px] bg-surface-muted text-ui text-muted max-md:pb-[45dvh]"
      data-map-loading=""
    >
      <MapIcon size={24} />
      <span>Laster kartet …</span>
    </div>
  );
}
/**
 * The map, its controls in a drawer's slot on phones. They stand in an element
 * of their own that's moved from slot to slot: rendered into each slot, they
 * were taken down and made anew as every sheet came and went.
 */
const MapInSlot = steady(function MapInSlot({ slot, ...props }: Omit<ComponentProps<typeof ProjectMap>, "controlsContainer"> & { slot: ControlsSlot | undefined }) {
  const [held] = useState(() => {
    if (typeof document === "undefined") return null;
    const element = document.createElement("div");
    element.className = "contents";
    return element;
  });
  useLayoutEffect(() => {
    if (!slot || !held) return;
    const place = () => {
      if (slot.current && held.parentElement !== slot.current) slot.current.append(held);
    };
    place();
    return slot.subscribe(place);
  }, [slot, held]);
  return <ProjectMap {...props} controlsContainer={slot ? held : undefined} />;
});

/**
 * Memoized: its props only change when the route does, so the layout's own
 * re-renders (such as Next.js syncing the URL the map writes) pass it by.
 */
export default memo(function Explorer({
  initialProjectId,
  initialProfile,
  initialEntry,
  initialPanel,
  initialSearch = "",
  mobileHint = false,
  initialReading = false,
}: {
  initialProjectId?: string;
  initialProfile?: string;
  /** An entry's address, such as `/utvikler/bane-nor` (see `lib/entries.ts`). */
  initialEntry?: string;
  /** A sidebar panel with a route of its own, such as `/forslag`. */
  initialPanel?: "suggestions";
  /** The query string the page was opened with: filters and map position. */
  initialSearch?: string;
  /** From the request's user agent, so phones render mobile on the server. */
  mobileHint?: boolean;
  /** Lesemodus, chosen in this browser (see `reading-mode.tsx`). */
  initialReading?: boolean;
}) {
  usePreloadPanels();
  const isMobile = useMediaQuery(mobileQuery, mobileHint);
  // Lesemodus: the list and panels across the window, the map put away. The
  // map isn't there until it's first shown; then it stays, hidden, so
  // coming back to it is at once, framed on what was read meanwhile.
  const [reading, setReading] = useState(initialReading);
  const [mapWanted, setMapWanted] = useState(!initialReading);
  if (!reading && !mapWanted) setMapWanted(true);
  const readingRef = useRef(reading);
  useLayoutEffect(() => {
    readingRef.current = reading;
  });
  // Lesemodus is instant: nothing slides, pops or fades, in code or CSS
  // (`data-instant` on the page reaches the phone's sheets, outside it).
  useLayoutEffect(() => {
    setInstantMotion(reading);
    document.documentElement.toggleAttribute("data-instant", reading);
    return () => {
      setInstantMotion(false);
      document.documentElement.removeAttribute("data-instant");
    };
  }, [reading]);
  // The list opens at the middle height, the map above it. Projects open in
  // their own drawer above it.
  const [snapPoint, setSnapPoint] = useState<DrawerSnapPoint | null>(
    middleSnapPoint,
  );
  const snapRef = useRef(snapPoint);
  /** A pan or zoom by hand under way, until the map settles. */
  const mapGesture = useRef(false);
  // A project opened over the map rests at the middle height with the list
  // at the same height behind it, so closing it leaves the list there. From
  // the full list, the list comes down to meet it, in step, and goes back up
  // as it closes (see `backToFullList`). Otherwise the list stays as it was,
  // put away while the project's sheet is lowered (sheets-under.ts).
  const meetPost = useRef(false);
  const meetPending = useRef(false);
  // Opened from the full list, a project leaves it as it was: closing the
  // project takes the list back to full height, scrolled where it was, its
  // projects kept in place until it comes down over the map again.
  const backToFullList = useRef(false);
  // Coming down to meet a project, the list moves a little quicker than the
  // project rises, so it is out from under it first.
  const [meetQuickly, setMeetQuickly] = useState(false);
  useEffect(() => {
    if (!meetQuickly) return;
    const timer = window.setTimeout(() => setMeetQuickly(false), meetTime);
    return () => window.clearTimeout(timer);
  }, [meetQuickly]);
  const drawerHandleRef = useRef<HTMLButtonElement>(null);
  // What opened each open project, for focus to go back to as it closes.
  const projectTriggers = useRef(new Map<string, HTMLElement | SVGElement>());
  const {
    user,
    canModerate,
    isModerator,
    setMemberView,
    requireLogin,
    openLogin,
  } = useAuth();
  const {
    projects,
    toCome,
    saved,
    activity,
    mutate,
    refresh,
    suggest,
    suggestions,
    alerts,
    checks = 0,
  } = useCommunity();
  /** A project's page, named by its title. */
  const pathOf = (id: string) =>
    projectHref(id, projects.find((project) => project.id === id)?.slug);
  const { news, markSeen } = useUnread();
  const [initial] = useState(() =>
    parseExploreState(new URLSearchParams(initialSearch)),
  );
  // The search the list shows (`q` in the address), and what's typed in its
  // field, which becomes it once chosen (see `chooseSearch`).
  const [query, setQuery] = useState(initial.query);
  const [{ draft, set: draftSet }, setDrafted] = useState({ draft: initial.query, set: 0 });
  /** Not as it's typed (`typeSearch`): the field takes it (see `SearchInput`). */
  const setDraft = (draft: string) => setDrafted(({ set }) => ({ draft, set: set + 1 }));
  // The search's results showing, and the row the arrows are on.
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchActive, setSearchActive] = useState(0);
  // Every hit asked for again, the map frames them again.
  const [hitsAsked, setHitsAsked] = useState(0);
  // Phones: the filter sheet; desktop: the filter popover.
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  // Desktop, in a narrow sidebar: the search opened out of its button over
  // the tabs. Wider, the field always shows and this changes nothing.
  const [status, setStatus] = useState<string[]>(initial.status);
  const [category, setCategory] = useState<string[]>(initial.category);
  const [sort, setSort] = useState(initial.sort);
  const [savedOnly, setSavedOnly] = useState(false);
  // "Varsler", from the account menu.
  const [alertsOpen, setAlertsOpen] = useState(false);
  // Moderators: Brukere, every registered user, from the shield's menu.
  const [usersAsked, setUsersOpen] = useState(false);
  const usersOpen = usersAsked && canModerate;
  // Desktop: the suggestion queue as a sidebar panel (`/forslag`), for
  // moderators alone: members have no page of their suggestions. Guests
  // opening its link get the login prompt over the list instead.
  const [suggestionsAsked, setSuggestionsOpen] = useState(
    initialPanel === "suggestions" && Boolean(user?.username),
  );
  const suggestionsOpen = suggestionsAsked && canModerate;
  // Its address, opened by someone who can't see it, is the explorer's.
  useEffect(() => {
    if (!suggestionsAsked || canModerate || !user) return;
    if (window.location.pathname === "/forslag")
      window.history.replaceState({}, "", `${mapPath}${window.location.search}`);
  }, [suggestionsAsked, canModerate, user]);
  const [selectedId, setSelectedId] = useState<string | null>(
    initialProjectId || null,
  );
  // Where in the project to open: an update, or a comment in the discussion.
  const [postTarget, setPostTarget] = useState<PostTarget>({});
  const [postId, setPostId] = useState<string | null>(initialProjectId || null);
  // Phones: a project opened from the map or the list opens at the middle
  // height, over the map centered on it; from elsewhere (its own address,
  // Lagret, another project), at the full one. From either it goes to any of
  // its heights (`panelSnapPoints`).
  const [postSnap, setPostSnap] = useState<{ id: string; point: DrawerSnapPoint } | null>(null);
  const pointOf = (id: string | null): DrawerSnapPoint => (postSnap && postSnap.id === id ? postSnap.point : 1);
  const postPoint = pointOf(postId);
  // It's being edited: at its full height, or folded.
  const [editingPost, setEditingPost] = useState(false);
  // And one opened by a press on track it made, in the transit layer's panel.
  const [editingStretch, setEditingStretch] = useState(false);
  // Its cross-sections or its roads drawn on the map.
  const postStreet = Boolean(useOpenStreet(postId ?? ""));
  // Desktop: the explorer list hidden, the map at full width. Panels still
  // open at normal width over the map, and closing them returns here.
  // The map's legend, off until asked for.
  const legendShown = useSyncExternalStore(
    subscribeLegend,
    storedLegend,
    () => false,
  );
  // Projects on the map, on until switched off.
  const projectsHidden = useSyncExternalStore(
    subscribeProjectsHidden,
    storedProjectsHidden,
    () => false,
  );
  // Tidsreise: the map and list as they stood, or will stand, in a year.
  const timeTravel = useTimeTravel({ projects, toCome, initialYear: initial.year });
  const collapsedPref = useSyncExternalStore(
    subscribeCollapsed,
    storedCollapsed,
    () => false,
  );
  const density = useSyncExternalStore(
    subscribeDensity,
    storedDensity,
    (): ListDensity => defaultDensity,
  );
  // Desktop: the OSM mode wants the whole map, so the list steps aside,
  // without its toggle, until the mode is off.
  const osmStored = useOsmModeStored();
  const osmFocus = canModerate && osmStored && !isMobile;
  const collapsed = !reading && (collapsedPref || osmFocus);
  const sidebarMode: SidebarMode = collapsed ? "collapsed" : "normal";
  const panelRef = useRef<HTMLElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  // Collapsing and expanding are instant: the list simply hides or shows.
  const explorerHidden = sidebarMode === "collapsed";
  // A resized sidebar only changes what lies over the map, so what stands
  // clear of it (legend, Tidsreise, the drawing map) lays out again once it
  // settles.
  const [, setPanelResized] = useState(0);
  // The place shown in "Velg sted". It follows the map's view, and picking
  // one moves the map there.
  const [place, setPlace] = useState(
    () =>
      findPlace(initial.place ?? "")?.name ?? "",
  );
  // Whether the view shows less than all of that place: then "Sted" offers
  // to zoom back out to it, at its top.
  const [viewZoomedIn, setPlaceZoomedIn] = useState(false);
  // Lesemodus shows no view: the place is all of it.
  const placeZoomedIn = viewZoomedIn && !reading;
  // A picked place holds while the map flies there.
  const placeHold = useRef<{ name: string; until: number } | null>(null);
  const lastZoom = useRef<number | null>(null);
  const [profileName, setProfileName] = useState<string | null>(
    initialProfile || null,
  );
  // An entry beside the map (`/utvikler/<navn>`, `/sted/<navn>`, `/tall`
  // …; see `lib/entries.ts`): over the project it was opened from
  // (`entryOverPost`), or under a project opened from it.
  const [entryPath, setEntryPath] = useState<string | null>(
    initialEntry || null,
  );
  const [entryOverPost, setEntryOverPost] = useState(false);
  // How the entry on top came: a step on ("push") or back or forward
  // ("pop"), for its panel to take focus and its scroll back; none for the
  // page's own.
  const [entryArrival, setEntryArrival] = useState<"push" | "pop" | null>(null);
  // The entry the one on top was opened from, and the project the open one
  // was, as their steps in the history have it (see `useTrail`); and how far
  // down the open project was as its step was left, for back to bring back.
  const [entryFrom, setEntryFrom] = useState<From | null>(null);
  const [postFrom, setPostFrom] = useState<From | null>(null);
  const [postScroll, setPostScroll] = useState(0);
  // An entry asked to be framed, once its panel is drawn (`openEntry`).
  const frameAsked = useRef<string | null>(null);
  // Phones: an entry's drawer rests at the middle height or the full one, or
  // folded to its header. One the page was opened on
  // stands at full height, as the server renders it.
  const [entrySnap, setEntrySnap] = useState<DrawerSnapPoint>(
    initialEntry ? 1 : middleSnapPoint,
  );
  const [modal, setModal] = useState<"profile" | null>(null);
  const [signOutOpen, setSignOutOpen] = useState(false);
  // Desktop: Innstillinger in a dialog over the map.
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Phones, signed out: the account tile's settings drawer.
  const [settingsSheetOpen, setSettingsSheetOpen] = useState(false);
  // Phones: a profile's drawer, and one's own, rests at the middle height or
  // the full one, or folded to its header. One the page was
  // opened on stands at full height, as the server renders it.
  const [profileSnap, setProfileSnap] = useState<DrawerSnapPoint>(
    initialProfile ? 1 : middleSnapPoint,
  );
  const [accountSnap, setAccountSnap] =
    useState<DrawerSnapPoint>(middleSnapPoint);
  // Phones: Lagret, Varsler, Forslag, Brukere and a new project open at full
  // height; the heights those open have been moved to since.
  const [pageSnaps, setPageSnaps] = useState<Partial<Record<Layer, DrawerSnapPoint>>>({});
  // The account panel opens on the profile, or on its settings; `n` starts
  // it afresh when the menu picks one while it is open.
  const [accountStart, setAccountStart] = useState<{
    view: "profile" | "settings";
    n: number;
  }>({ view: "profile", n: 0 });
  const [editorOpen, setEditorOpen] = useState(false);
  // What a new project starts from, such as a road from OpenStreetMap;
  // a new key starts the editor afresh.
  /** The header page shown, alone of its kind; none for the list. */
  function showSection(next: SectionLayer | null) {
    setModal(next === "account" ? "profile" : null);
    setSavedOnly(next === "saved");
    setAlertsOpen(next === "alerts");
    setUsersOpen(next === "users");
    setSuggestionsOpen(next === "suggestions");
  }
  const [editorSeed, setEditorSeed] = useState<{
    key: number;
    draft?: Partial<Project>;
    /** Where its drawing map opens, such as a right-clicked spot. */
    view?: MapView;
    /** The agent's suggestion it's made from, resolved by saving it. */
    suggestionId?: string;
  }>({ key: 0 });
  // The desktop map's right-click menu, while open.
  const [mapMenu, setMapMenu] = useState<MapContextMenuAt | null>(null);
  // Stable, as the map's props are; once its code is in.
  const openMapMenu = useCallback(
    (at: MapContextMenuAt) => void mapMenuPart.load().then(() => setMapMenu(at), () => {}),
    [],
  );
  // The editor's own close, which asks before dropping a draft.
  const editorClose = useRef<(() => void) | null>(null);
  const editorDirty = useRef<(() => boolean) | null>(null);
  // As the open project's, while it holds unsaved edits.
  const editsClose = useRef<(() => void) | null>(null);
  // And as that whose track was pressed, in the transit layer's panel.
  const stretchEdits = useRef<(() => void) | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  // What was typed into the search before the page hydrated: React leaves
  // the field's text as it hydrates, but not in `query`, so the next render
  // would wipe it.
  useLayoutEffect(() => {
    const typed = searchRef.current?.value;
    if (!typed) return;
    setQuery(typed);
    setDraft(typed);
  }, []);
  // Phones: the dock's field, a button that raises the search's sheet
  // (`raiseSearch`), and the sheet's own field beside it.
  const dockFieldRef = useRef<HTMLButtonElement>(null);
  const searchFieldRef = useRef<HTMLDivElement>(null);
  const raiseSearch = useRef<() => void>(() => {});
  const filterButtonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLElement>(null);
  const listContentRef = useRef<HTMLDivElement>(null);
  const listTopFade = useRef<HTMLDivElement>(null);
  const listBottomFade = useRef<HTMLDivElement>(null);
  const sidebarHeader = useRef<HTMLElement>(null);
  useFloatingHeader(sidebarHeader, !isMobile);

  // The map is the place filter: the list holds what its view covers.
  const mapApi = useRef<MapApi | null>(null);
  // What was asked of the map before it was up (a place picked, a search's
  // hits framed): the page hydrates before the map's code is in, so on a
  // slow phone a pick can come first. Done once the map is ready, in place
  // of the address's own framing.
  const beforeMap = useRef<((api: MapApi) => void) | null>(null);
  // Not up as the page opened (Lesemodus), so not on the address's view.
  const mapLate = useRef(initialReading);
  const withMap = (act: (api: MapApi) => void) => {
    if (mapApi.current) act(mapApi.current);
    else beforeMap.current = act;
  };
  // Every view the map settles on lands in this ref. React only hears of
  // one when the projects in it change.
  const mapViewRef = useRef<MapViewChange | null>(null);
  const postView = useRef<{
    id: string;
    before: MapViewChange | null;
    /** Opened from the map: closing leaves the list scrolled as it was. */
    fromMap: boolean;
  } | null>(null);
  // Map moves after closing a project wait until history has stepped back:
  // replacing the URL mid-step makes Next.js reload the page.
  const afterPop = useRef<(() => void) | null>(null);
  const steppingBack = useRef(false);
  function stepBack(steps = 1) {
    steppingBack.current = true;
    window.history.go(-steps);
  }
  // The hovered card's project, drawn highlighted on the map.
  const hoveredId = useRef<string | null>(null);
  function highlight(id: string | null) {
    hoveredId.current = id;
    mapApi.current?.highlight(id);
  }
  // Moderators: OpenStreetMap railways and roads as candidates for projects.
  const osm = useOsmReview({
    allowed: canModerate,
    projects,
    // Clear of the bar and card over the top of the map.
    onFrame: (points) => mapApi.current?.fit(points, { maxZoom: 14, top: 230 }),
  });

  // Trains, metros, trams and boats over the map, with live departures. A
  // station or a stretch of line picked on the map opens as a panel, in a
  // project's place; on phones its sheet rests at the middle height, the
  // pick moved clear above it, and a tap on the map away from the layer
  // closes it, as it does a project opened from the map.
  const [transitSnap, setTransitSnap] =
    useState<DrawerSnapPoint>(middleSnapPoint);
  // A vehicle's sheet is a small one, all of it over the map; or folded.
  const [vehicleSnap, setVehicleSnap] = useState<DrawerSnapPoint>(vehicleSnapPoint);
  const transit = useTransit({
    onPick: (pick) => {
      // Another picked over a folded one comes up from it.
      if (pick.kind === "vehicle") {
        setVehicleSnap(vehicleSnapPoint);
        // The list lies no higher under it than it does folded.
        setSnapPoint(compactSnapPoint);
      } else if (!transit.pick || transit.pick.kind === "vehicle" || isFolded(transitSnap)) setTransitSnap(middleSnapPoint);
      // It shows over what's open, which stays a step back; another picked
      // from it takes its place (but not a project's, loaded anew at a
      // stretch's address, its step's mark still on it).
      const again = Boolean(window.history.state?.station) && !postId;
      if (postId || entryPath || profileName) clearPanels();
      window.history[again ? "replaceState" : "pushState"](
        { station: true, sectionBelow: section },
        "",
        withSearch(section === "suggestions" ? "/forslag" : mapPath),
      );
    },
    cover: () => {
      if (isMobile) {
        const height = window.innerHeight;
        return {
          left: 0,
          right: window.innerWidth,
          // The map's credits ride the sheet's top edge.
          top: height - (transit.pick?.kind === "vehicle" ? vehicleMapInset : middleMapInset()) - 32,
          bottom: height,
        };
      }
      // Its panel lies in the sidebar, over the map's left edge.
      return { left: 0, right: sidebarCover(), top: 0, bottom: window.innerHeight };
    },
    // Beside its panel (above its sheet, on phones), under the transit bar.
    onFrame: (points) =>
      afterPaint(() =>
        mapApi.current?.fit(points, { maxZoom: 14, ...(isMobile ? { top: 64, bottom: middleMapInset() } : { top: 116, left: sidebarCover() }) }),
      ),
    closeOnMapTap: isMobile && !editingStretch,
    sheets: isMobile,
    taken: writingOverMap,
    year: timeTravel.on ? timeTravel.year : null,
  });
  // Closed otherwise than by a step back (the layer turned off, a tap on
  // the map away from it): its step goes with it.
  const pickShown = Boolean(transit.pick);
  const hadPick = useRef(false);
  useEffect(() => {
    if (!pickShown && hadPick.current && window.history.state?.station && !steppingBack.current) {
      steppingBack.current = true;
      window.history.back();
    }
    hadPick.current = pickShown;
  }, [pickShown]);
  // Its panel's code, once the network shows, so a station opens at once.
  useEffect(() => {
    if (transit.near) void Promise.all([TransitPanel.load(), SectionTrains.load()]).catch(() => {});
  }, [transit.near]);

  // The map's streets, close in: one pressed opens as a panel in a
  // project's place, as a station does, but not over an open project, whose
  // the map is; a project's "Vis i kartet" brings the map in close over
  // where its section is cut.
  const [streetSnap, setStreetSnap] = useState<DrawerSnapPoint>(middleSnapPoint);
  const streetPicked = useRef<(at: Point) => void>(() => {});
  const showOnStreet = useRef<(places: Point[]) => void>(() => {});
  const streets = useStreets({
    // Phones: nor under what lies over a street's sheet, lowered.
    pressable: !postId && !(isMobile && (entryPath || profileName || editorOpen)),
    onPick: useCallback(({ on }: StreetPick) => streetPicked.current(on.foot), []),
    onShow: useCallback((places: Point[]) => showOnStreet.current(places), []),
  });
  useEffect(() => {
    streetPicked.current = (at: Point) => {
      if (postId) closePost(false);
      transit.close();
      if (!streets.pick || isFolded(streetSnap)) setStreetSnap(middleSnapPoint);
      // Under the sheet or the panel it opens, it moves clear, to the middle
      // of the map left in sight.
      const bottom = isMobile ? middleMapInset() : 0;
      afterPaint(() =>
        withMap((api) => {
          const { south, west, north, east } = api.boundsAbove(bottom + clearOfPanel, isMobile ? 0 : sidebarCover() + clearOfPanel);
          const [lat, lng] = at;
          if (lat < south || lat > north || lng < west || lng > east) api.center([at], { bottom });
        }),
      );
    };
    showOnStreet.current = (places: Point[]) => {
      // Lesemodus has no map to show it on.
      if (reading) toggleReading();
      // On phones the project's sheet steps down to its middle, the cut above it.
      if (isMobile) movePost(middleSnapPoint);
      // A large place on a small map: still where the streets are drawn to scale (`streetZoom.whole`), or there'd be nothing of it to see.
      withMap((api) => api.fit(places, { bottom: isMobile ? middleMapInset() : undefined, minZoom: 16, maxZoom: 18.5 }));
    };
  });

  // The transit layer, with every project for its railways being built to
  // name theirs, and to open as one is pressed.
  const openFromTransit = useRef((id: string) => openPost(id, {}, true));
  useEffect(() => {
    openFromTransit.current = (id: string) => openPost(id, {}, true);
  });
  const openFromPanel = useCallback((id: string) => openFromTransit.current(id), []);
  const tracks = useProjectTracks(transit.near, projects);
  // On the map: the project that made the stretch the panel tells of, drawn
  // whole, or outlined round the line opened from it; and marked, the one
  // pointed at in the panel.
  const { pick: transitPick, before: pickBefore, pointed } = transit;
  const stretch = transitPick?.kind === "section" ? transitPick : transitPick?.kind === "line" && pickBefore?.kind === "section" ? pickBefore : null;
  const maker = useMemo(() => (stretch && tracks?.madeBy(stretch.corridor, stretch.point)) ?? null, [tracks, stretch]);
  const openedProject = maker?.id ?? null;
  const openedAlone = stretch === transitPick;
  // The stretch's panel is that project's page, what runs on it a tab of it
  // (`stretchPost`). Held to for as long as the stretch is open: an edit of
  // the project under way stays, whatever else becomes of it meanwhile.
  const [stretchOf, setStretchOf] = useState<{ pick: TransitPick; project: ListProject } | null>(null);
  if (transitPick && maker && openedAlone && stretchOf?.pick !== transitPick) setStretchOf({ pick: transitPick, project: maker });
  /** The project whose page a pick's panel is, as it is now, or as it was if it's since been deleted. */
  const projectOfPick = (pick: TransitPick | null) =>
    pick && stretchOf && stretchOf.pick === pick ? (projects.find(({ id }) => id === stretchOf.project.id) ?? stretchOf.project) : undefined;
  const stretchProject = projectOfPick(transitPick);
  const transitLayer = useMemo(
    () => ({
        ...transit.layer,
        projects,
        tracks,
        project: pointed,
        opened: openedProject === null ? null : { id: openedProject, alone: openedAlone },
        onProject: (id: string) => openFromTransit.current(id),
      }),
    [transit.layer, projects, tracks, pointed, openedProject, openedAlone],
  );

  // Brought forward, the network's colours, views and vehicles come up over
  // the same map, its projects those of its own kind; the list stays, but on
  // phones folds down, out of the map's way.
  const { on: transitOn, toggle: switchTransit } = transit;
  const { today } = timeTravel;
  const toggleTransit = useCallback(() => {
    if (!transitOn) {
      today();
      if (isMobile) setSnapPoint(compactSnapPoint);
    }
    switchTransit();
  }, [transitOn, switchTransit, today, isMobile]);
  const toggleProjects = useCallback(() => {
    storeProjectsHidden(!projectsHidden);
  }, [projectsHidden]);

  const transitBar = (
    <TransitBar
      view={transit.view}
      onView={transit.setView}
      hidden={transit.hidden}
      onMode={transit.toggleMode}
      projects={!projectsHidden}
      onProjects={toggleProjects}
      vehicles={transit.vehicles}
      onVehicles={transit.toggleVehicles}
      onClose={toggleTransit}
      phone={isMobile}
      className="animate-backdrop-in"
    />
  );

  const timeTravelBar = (
    <TimeTravelBar slider={timeTravel.slider} onClose={timeTravel.toggle} phone={isMobile} className="animate-backdrop-in" />
  );

  // Kartlag's switches beside its base maps: the projects. Each mode has
  // its own bar over the map (transit's lines and vehicles are in its).
  const mapOverlays = useMemo(
    () => [
      {
        label: "Prosjekter",
        icon: <Shapes size={18} />,
        on: !projectsHidden,
        onToggle: toggleProjects,
        quiet: true,
      },
    ],
    [projectsHidden, toggleProjects],
  );
  // The map's modes, one at a time, each a button over the map. Turning one
  // on turns off the one that was.
  const mapModes = useMemo(() => {
    type Mode = { label: string; icon: ReactNode; on: boolean; toggle: () => void };
    const modes: Mode[] = [
      { label: "Tidsreise", icon: <CalendarClock size={20} aria-hidden="true" />, on: timeTravel.open, toggle: timeTravel.toggle },
      { label: "Kollektivtransport", icon: <TramFront size={20} aria-hidden="true" />, on: transit.on, toggle: toggleTransit },
      ...(osm.allowed
        ? [{ label: "Nye veier og baner", icon: <Construction size={20} aria-hidden="true" />, on: osm.on, toggle: osm.toggle }]
        : []),
    ];
    return modes.map((mode) => ({
      label: mode.label,
      icon: mode.icon,
      on: mode.on,
      onToggle: () => {
        if (!mode.on) modes.find((one) => one.on)?.toggle();
        mode.toggle();
      },
    }));
  }, [timeTravel.open, timeTravel.toggle, transit.on, toggleTransit, osm.allowed, osm.on, osm.toggle]);

  // Over them, close in: planned streets, or today's. With none in sight, a
  // press says so and offers the way to the nearest.
  const planSwitch = streets.switch;
  const showNearestPlan = useRef(() => {});
  const streetSwitch = useMemo(
    () =>
      planSwitch && {
        label: "Planlagte gater",
        icon: <Road size={20} aria-hidden="true" />,
        on: planSwitch.on,
        onToggle() {
          if (!planSwitch.inView) return notify("Ingen planlagte gater her", { info: true, action: { label: "Vis nærmeste", run: () => showNearestPlan.current() } });
          planSwitch.toggle();
          sayStreets(!planSwitch.on);
        },
      },
    [planSwitch],
  );

  const openSearch = useCallback(() => {
    if (
      !readingRef.current &&
      (postId || entryPath || profileName || modal || savedOnly || alertsOpen || usersOpen || suggestionsOpen)
    )
      return;
    // A collapsed list comes back to show what it finds.
    if (isMobile) return raiseSearch.current();
    flushSync(() => {
      if (storedCollapsed()) storeCollapsed(false);
    });
    searchRef.current?.focus({ preventScroll: true });
  }, [isMobile, modal, postId, entryPath, profileName, savedOnly, alertsOpen, usersOpen, suggestionsOpen]);

  const { syncUrl, syncSoon, withSearch } = useUrlSync({
    state: {
      query,
      status,
      category,
      sort,
      year: timeTravel.on ? timeTravel.year : undefined,
    },
    view: () => mapViewRef.current ?? initial.view,
    street: (path) => {
      const id = routeProjectId(path, projects);
      return id ? streetChoiceParams(streetChoice(id)) : [];
    },
    paused: () => steppingBack.current,
  });
  // What an open project shows of its street is in its address too, read
  // here before anything writes it anew.
  const [cameFor] = useState(() => initialProjectId && streetChoiceIn(new URLSearchParams(initialSearch)));
  useLayoutEffect(() => {
    if (initialProjectId && cameFor) chooseStreet(initialProjectId, cameFor);
  }, [initialProjectId, cameFor]);
  useEffect(() => onStreetChosen(syncSoon), [syncSoon]);
  // The open project's address follows its slug: after it's renamed, or
  // when it was opened by one it had before.
  const openSlug = projects.find((project) => project.id === postId)?.slug;
  useEffect(() => {
    const shown = routeParam(window.location.pathname, "/prosjekt/");
    if (!postId || !openSlug || shown === undefined || shown === openSlug) return;
    if (steppingBack.current) return;
    replaceUrl(withSearch(projectHref(postId, openSlug)));
  }, [postId, openSlug, withSearch]);

  function enterPostView(id: string, frame = true, fromMap = false) {
    // Phones: what of the map is in sight above the list right now, which its
    // last view may predate if the list has changed height since.
    const view = mapViewRef.current;
    postView.current = {
      id,
      fromMap,
      before: postView.current
        ? postView.current.before
        : view && isMobile && mapApi.current
          ? { ...view, bounds: mapApi.current.boundsAbove(mapInset.current) }
          : view,
    };
    // Phones: under its sheet; see `framePostUnder`.
    if (isMobile) return;
    const project = projects.find((item) => item.id === id);
    // Clear of the panel, over the map's left edge (`leftInset`), once
    // the panel is drawn.
    if (frame && project)
      afterPaint(() => mapApi.current?.fit(framePoints(project, projects), { maxZoom: postZoom(id) }));
  }
  /** How near a project is framed: one drawn as the street it plans, as near as that shows well. */
  const postZoom = (id: string) =>
    streets.plans.some(({ projectId }) => projectId === id) ? 17.5 : undefined;
  // Phones: the project the map has been brought to, once each time it's open.
  const framedPost = useRef<string | null>(null);
  /**
   * Phones: a project opened at its full height leaves the map where it was,
   * out of sight. Before its sheet comes down, the map under it is brought to
   * the project, above where the sheet comes to rest, still unseen. One
   * linked to with a view of the map keeps its zoom.
   */
  function framePostUnder() {
    if (!isMobile || !postId || postPoint !== 1 || framedPost.current === postId) return;
    const project = projects.find((item) => item.id === postId);
    if (!project) return;
    framedPost.current = postId;
    const points = framePoints(project, projects);
    const options = { bottom: middleMapInset(), maxZoom: postZoom(postId), unseen: true };
    withMap((api) =>
      initial.view && postId === initialProjectId ? api.center(points, options) : api.fit(points, options),
    );
  }
  /** What opened in the year shown, over the time rail and beside the list. */
  const showInYear = useCallback(
    (box: Point[]) => {
      if (isMobile && snapPoint === 1) setSnapPoint(middleSnapPoint);
      afterPaint(() => mapApi.current?.fit(box, { maxZoom: 13, ...(isMobile ? { top: 64, bottom: middleMapInset() } : { left: sidebarCover(), bottom: 90 }) }));
    },
    [isMobile, snapPoint],
  );
  /** Desktop: how far over the map's left edge the sidebar reaches. */
  function sidebarCover() {
    return sidebarInset + panelWidth(panelRef.current);
  }
  /**
   * The same as CSS, for what lays out beside it, without measuring: the
   * server and the first render know only the default width.
   */
  function sidebarCoverCss() {
    const set = panelRef.current?.style.getPropertyValue("--panel-width");
    return `calc(${set || defaultSidebarWidth} + ${sidebarInset}px)`;
  }
  function leavePostView() {
    const view = postView.current;
    if (!view) return;
    postView.current = null;
    // Back to where the project was opened from. Phones: the list may come to rest at another height than it had, so
    // the middle of what was in sight comes back above where it will rest,
    // at the zoom it had.
    if (view.before && isMobile)
      mapApi.current?.show(
        view.before,
        view.before.bounds,
        listMapInset(listPointAfterPost()),
      );
    else if (view.before) mapApi.current?.show(view.before);
    else if (isMobile && mapViewRef.current && mapApi.current) {
      // Moved by hand meanwhile, it stays: the list follows it there now,
      // another list, from its top, as when the map is moved over it.
      listRef.current?.scrollTo({ top: 0 });
      return onMapView({
        ...mapViewRef.current,
        bounds: mapApi.current.boundsAbove(listMapInset(listPointAfterPost())),
      });
    }
    // The folded list shows only its filters, so it stays at its top.
    if (isMobile && snapPoint === compactSnapPoint) return;
    // Opened from the map, its card isn't what the list was showing: the
    // list stays where it was scrolled.
    if (view.fromMap) return;
    // A section's place is in its programme's card.
    const id = CSS.escape(view.id);
    requestAnimationFrame(() =>
      listRef.current
        ?.querySelector(`[data-card-id="${id}"], [data-section-id="${id}"]`)
        ?.scrollIntoView({ block: "nearest" }),
    );
  }

  // A step through history before all the projects are in: which of them its
  // address names is read once they are.
  const popped = useRef(false);
  const onPopState = useEffectEvent(() => {
    if (toCome) return void (popped.current = true);
    // Stepped back out of the explorer, to a page of its own: Next.js takes
    // it from here.
    if (!isExplorerPath(pathSegments(window.location.pathname))) return;
    // Back out of a new project being written: it asks first, its step put
    // back meanwhile. What's under it is as it was, either way.
    if (editorOpen) {
      if (window.history.state?.editor) {
        steppingBack.current = false;
        return;
      }
      if (editorDirty.current?.()) {
        editorClose.current?.();
        window.history.forward();
        return;
      }
      setEditorOpen(false);
      steppingBack.current = false;
      return;
    }
    // Entries keep the query string they had; the current filters win once
    // Next.js has handled the step, which can take a fetch after a reload.
    // Until then the URL stays put: replacing it mid-step makes Next.js
    // reload the page.
    steppingBack.current = true;
    const after = afterPop.current;
    afterPop.current = null;
    whenNextSettled(() => {
      steppingBack.current = false;
      syncUrl();
      syncPickPath();
      after?.();
    });
    // Lesemodus's results lie over what was open: a step leaves them too.
    if (reading && searchOpen) cancelSearch();
    const path = window.location.pathname;
    const state = window.history.state ?? {};
    // A header page (Lagret, Forslag) is a step of its own, and stays open
    // under what was opened from it.
    showSection(path === "/forslag" ? "suggestions" : (state.section ?? state.sectionBelow ?? null));
    // As does a station, whose panel its step brings back. A stretch's step
    // may have its project's address (`pickPath`): with no stretch to bring
    // back, the page loaded anew since, that's the project's own page.
    const station = Boolean(state.station) && (Boolean(transit.pick) || (transit.near && transit.reopen()));
    if (!station) transit.close();
    else if (!transit.pick && isFolded(transitSnap)) setTransitSnap(middleSnapPoint);
    const profile = routeParam(path, "/profil/");
    if (profile) {
      // Moving forward into a profile keeps whatever it was opened over,
      // and opens at the height it did from there.
      if (!profileName)
        setProfileSnap(
          state.profileOver ? projectHeight(state.profileOver) : middleSnapPoint,
        );
      setProfileName(profile);
      setPostId(state.profileOver ?? null);
      return;
    }
    setProfileName(null);
    // An entry on top, over the project it was opened from (`entryOver`),
    // or one under the project on top (`entryBelow`).
    const entryHere = entryOfPath(path);
    const over: string | null = entryHere ? (state.entryOver ?? null) : null;
    const nextEntry = entryHere?.path ?? state.entryBelow ?? null;
    const next = entryHere ? over : station ? null : (routeProjectId(path, projects) ?? null);
    if (next && !entryHere) chooseStreet(next, streetChoiceIn(new URLSearchParams(window.location.search)));
    const entryMoved = nextEntry !== entryPath || (nextEntry !== null && (over !== null) !== entryOverPost);
    // Phones: what comes back comes over the map, not over the search.
    if (isMobile) setSearchOpen(false);
    if (entryHere) setEntryArrival("pop");
    // Come back on top, at the height it opened at from what it lies over.
    if (entryHere && !entryPath)
      setEntrySnap(over ? projectHeight(over) : middleSnapPoint);
    setEntryPath(nextEntry);
    setEntryFrom(entryHere ? (state.entryFrom ?? null) : null);
    setEntryOverPost(over !== null);
    // A project come back to stands over the map again where it did, up from
    // its header if it was folded; or, as when it opened, at its full height
    // over a panel that has it.
    const reopened = next !== null && next !== postId;
    const page: SectionLayer | null = state.section ?? state.sectionBelow ?? null;
    const overPanel = (page !== null && layerPoint(page) === 1) || (nextEntry !== null && entrySnap === 1);
    const overMap = isMobile && reopened && pointOf(next) !== 1 && !overPanel;
    if (reopened) setPostSnap(overMap ? { id: next, point: middleSnapPoint } : null);
    // The full list comes down to it.
    if (overMap && snapPoint === 1) meetPost.current = backToFullList.current = true;
    setPostId(next);
    // Closed by the browser's Back, a project gives focus back to what
    // opened it, as by its own; or, one lying ready under it (Lesemodus on
    // phones), to that one's title. One drawn anew takes focus itself.
    if (postId && next !== postId) {
      const trigger = projectTriggers.current.get(postId);
      projectTriggers.current.delete(postId);
      const under = next && next === postTrail.under?.id ? next : null;
      requestAnimationFrame(() => {
        const active = document.activeElement;
        if (active && active !== document.body && !active.closest("[inert], [data-exiting], [data-leaving]")) return;
        const back = trigger?.isConnected
          ? trigger
          : under && document.querySelector<HTMLElement>(`[data-project-post="${CSS.escape(under)}"] #project-card-title`);
        if (back) back.focus({ preventScroll: true });
      });
    }
    setPostFrom(entryHere ? null : (state.postFrom ?? null));
    setPostScroll(entryHere ? 0 : (state.postScroll ?? 0));
    // An entry on top shows its projects, none of them picked out.
    setSelectedId(entryHere ? null : next);
    if (entryMoved) {
      // The map goes back to where it was on that step, as its address
      // kept it, but stays on a place one leaves for the list.
      if (next) enterPostView(next, false);
      else postView.current = null;
      const view = parseView(new URLSearchParams(window.location.search).get("kart"));
      const leftPlace = !next && !nextEntry && entryOfPath(entryPath ?? "")?.kind === "place";
      if (view && !leftPlace) afterPaint(() => withMap((api) => api.show(view)));
      return;
    }
    if (reopened) {
      enterPostView(next);
      // Phones: over the map again, the map comes to it as when it opened.
      const project = projects.find((item) => item.id === next);
      if (overMap && project) {
        framedPost.current = next;
        afterPaint(() => mapApi.current?.center(framePoints(project, projects), { bottom: middleMapInset() }));
      }
    } else if (!next) leavePostView();
  });
  useEffect(() => {
    if (toCome || !popped.current) return;
    popped.current = false;
    onPopState();
  }, [toCome]);
  // The last key pressed, cleared by a press on the search: tabbed into,
  // it waits for a key before showing what it offers, so the list it
  // would cover stays on the way through the page.
  const lastKey = useRef("");
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      lastKey.current = event.key;
      // "/", but where one is written, or ⌘K and Ctrl K from anywhere.
      const command =
        event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey;
      const slash =
        event.key === "/" &&
        !(event.target instanceof HTMLInputElement) &&
        !(event.target instanceof HTMLTextAreaElement);
      if ((command || slash) && !document.querySelector(overlaysOpen)) {
        event.preventDefault();
        slashSearch();
      }
      // The results left open, the field left: Escape closes them, unless
      // it's for a panel or dialog over them.
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !document.querySelector("dialog[open]")
      )
        escapeSearch();
    };
    window.addEventListener("keydown", keys);
    window.addEventListener("popstate", onPopState);
    return () => {
      window.removeEventListener("keydown", keys);
      window.removeEventListener("popstate", onPopState);
    };
  }, [openSearch]);
  const escapeSearch = useEffectEvent(() => {
    if (searchOpen && (liveLayers.length === 0 || reading || searchOver)) cancelSearch();
  });

  const savedIds = useMemo(() => new Set(saved), [saved]);
  const savedProjects = useMemo(
    () => projects.filter((project) => savedIds.has(project.id)),
    [projects, savedIds],
  );

  // A search lists every hit, wherever it is; the map follows them.
  const searching = query.trim() !== "";
  const {
    placesOf,
    matching,
    mapProjects,
    needle,
    searchHits,
    listed: yearListed,
    sectionLists,
  } = useProjectList({
    // In Tidsreise, those there in the year, in their status then.
    projects: timeTravel.projects,
    activity,
    query,
    status,
    category,
    sort,
    selectedId,
    // The place "Sted" names, inferred from the map or picked; never the
    // map's view itself, so panning and zooming leave the list as it is.
    place: searching ? "" : place,
  });
  // Tidsreise's "N åpner i 2030" pressed: only what's done that year, a
  // programme while any of its sections is.
  const openingOnly = timeTravel.openingOnly;
  const rowOpens = useCallback(
    (row: ListProject) =>
      isOpening(row) || (sectionLists.get(row.id)?.some(isOpening) ?? false),
    [sectionLists],
  );
  const listItems = useMemo(
    () => (openingOnly ? yearListed.filter(rowOpens) : yearListed),
    [openingOnly, rowOpens, yearListed],
  );
  // An open programme's sections are selected with it.
  const openSections = useMemo(
    () =>
      sectionsOf(
        projects.find((project) => project.id === selectedId),
        projects,
      ).map((section) => section.id),
    [projects, selectedId],
  );
  // The entry's panel keeps it while sliding away.
  const [panelEntryPath, setPanelEntryPath] = useState(entryPath);
  if (entryPath && entryPath !== panelEntryPath) setPanelEntryPath(entryPath);
  const entry = useMemo(() => {
    const ref = panelEntryPath ? entryOfPath(panelEntryPath) : undefined;
    return ref ? readEntry(ref, projects) : undefined;
  }, [panelEntryPath, projects]);
  // An open entry's projects alone on the map (its programmes by their
  // sections), whatever the list's filters, in Tidsreise as they stood.
  const entryShown = useMemo(() => {
    if (!entryPath || !entry || !gathers(entry)) return null;
    const ids = new Set(
      entry.projects.flatMap((project) =>
        project.programme ? (project.sections ?? []) : [project.id],
      ),
    );
    return timeTravel.projects.filter(
      (project) => !project.programme && ids.has(project.id),
    );
  }, [entryPath, entry, timeTravel.projects]);
  // Projects switched off in the layer menu: only the open one (and an open
  // programme's sections) stays on the map, so it still shows where it lies,
  // in Tidsreise even in a year it isn't there.
  const shownMapProjects = useMemo(() => {
    // With the transit layer on, those that are its own.
    const base = entryShown ?? (transit.on ? mapProjects.filter(isTransitProject) : mapProjects);
    const shown =
      projectsHidden || openingOnly
        ? base.filter(
            (project) =>
              project.id === selectedId ||
              openSections.includes(project.id) ||
              (!projectsHidden && isOpening(project)),
          )
        : base;
    // A programme has no drawing of its own: its sections stand for it.
    const open = projects.find((project) => project.id === selectedId);
    const kept = open?.programme
      ? projects.filter((project) => openSections.includes(project.id))
      : open
        ? [open]
        : [];
    const missing = kept.filter(
      (project) => !shown.some((other) => other.id === project.id),
    );
    return missing.length ? [...shown, ...missing] : shown;
  }, [projectsHidden, openingOnly, mapProjects, entryShown, projects, selectedId, openSections, transit.on]);

  // The map takes what it shows at low priority: what opens (an entry, its
  // list) paints first, the map's marks after.
  const mapShownProjects = useDeferredValue(shownMapProjects);
  const streetLayer = useStreetsWith(streets.layer, mapShownProjects, projects, timeTravel.on ? timeTravel.year : null);
  useEffect(() => {
    showNearestPlan.current = () => {
      const view = mapViewRef.current;
      const places = streetLayer.plans.flatMap(({ line, sections, drawing }) => [...(drawing?.roads.map((road) => road.line[Math.floor(road.line.length / 2)]) ?? []), ...sections.map(({ at }) => at ?? line[Math.floor(line.length / 2)])]);
      if (!view || !places.length) return;
      const away = (place: Point) => metresApart(view.center, place);
      if (!streets.planned) sayStreets(true);
      streets.showPlanned();
      withMap((api) => api.fit([places.reduce((a, b) => (away(b) < away(a) ? b : a))], { bottom: isMobile ? middleMapInset() : undefined, maxZoom: 17.5 }));
    };
  });

  // The project and profile panels keep theirs while sliding away.
  const [panelPostId, setPanelPostId] = useState(postId);
  if (postId && postId !== panelPostId) setPanelPostId(postId);
  // Lesemodus on phones: the page each was opened from, under it. By what's
  // open, which the panels' own follow a render on: where it came from is
  // the open one's.
  const trailing = reading && isMobile;
  const entryTrail = useTrail(trailing, entryPath ?? panelEntryPath, entryFrom);
  const postTrail = useTrail(trailing, postId ?? panelPostId, postFrom);
  const [entryUnder, entryLeaving] = [entryTrail.under?.id, entryTrail.leaving];
  const trailEntries = useMemo(
    () =>
      [entryUnder, entryLeaving].flatMap((path) => {
        const ref = path ? entryOfPath(path) : undefined;
        return (ref && readEntry(ref, projects)) ?? [];
      }),
    [entryUnder, entryLeaving, projects],
  );
  const [panelProfileName, setPanelProfileName] = useState(profileName);
  if (profileName && profileName !== panelProfileName)
    setPanelProfileName(profileName);
  const found = projects.find((project) => project.id === panelPostId);
  // A project deleted while open keeps showing until its panel has closed.
  const [heldPost, setHeldPost] = useState(found);
  if (found && found !== heldPost) setHeldPost(found);
  const post = found ?? (heldPost?.id === panelPostId ? heldPost : undefined);
  useDocumentTitle({
    // A project under the entry opened from it isn't what shows.
    project: postId ? (entryPath && entryOverPost ? undefined : found?.title) : entryPath ? undefined : stretchProject?.title,
    entry: entryPath && entry ? entryHeadline(entry) : undefined,
    profile: profileName,
    suggestions: suggestionsOpen,
  });

  // The panel stack over the explorer, bottom to top: layers in the sidebar
  // on desktop, drawers on phones. A header page (Lagret, Forslag, your
  // profile) can hold a project, which can hold a profile.
  const section: SectionLayer | null = suggestionsOpen
    ? "suggestions"
    : modal === "profile"
      ? "account"
      : savedOnly
        ? "saved"
        : alertsOpen
          ? "alerts"
          : usersOpen
            ? "users"
            : null;
  // Kept under what's opened from it; one's own profile, on phones, isn't.
  const sectionBelow = section === "account" && isMobile ? null : section;
  // An entry lies under the project opened from it, or over the one it
  // was opened from.
  const liveLayers: Layer[] = [
    ...(section ? [section] : []),
    ...(transit.pick ? ["transit" as const] : []),
    ...(streets.pick ? ["street" as const] : []),
    ...(entryPath && !entryOverPost ? ["entry" as const] : []),
    ...(postId ? ["project" as const] : []),
    ...(entryPath && entryOverPost ? ["entry" as const] : []),
    ...(profileName ? ["profile" as const] : []),
    ...(editorOpen && user ? ["editor" as const] : []),
  ];
  const topLayer = liveLayers.at(-1) ?? null;
  // Desktop beside the map: the search over the panel on top, from an
  // entry's Søk, "/" or ⌘K, in a sheet of its own over the panels (the
  // sidebar's own is under them).
  const [searchOverState, setSearchOver] = useState(false);
  const searchOver = searchOverState && !reading && !isMobile;
  const openSearchOver = useCallback(() => {
    flushSync(() => setSearchOver(true));
    searchRef.current?.focus({ preventScroll: true });
  }, []);
  const slashSearch = useEffectEvent(() => {
    // Not over a new project half filled in.
    if (!isMobile && !reading && topLayer && topLayer !== "editor") openSearchOver();
    else openSearch();
  });
  const { layers, exiting, held, setHeld, exited, leaving, rememberTrigger } =
    usePanelLayers({
      live: liveLayers,
      entryOverProject: entryOverPost,
      isMobile,
      panelRef,
    });
  const panelClosing = !postId && leaving("project");
  if (!postId && !panelClosing && panelPostId) setPanelPostId(null);
  if (!profileName && !leaving("profile") && panelProfileName)
    setPanelProfileName(null);
  if (!entryPath && !leaving("entry") && panelEntryPath) setPanelEntryPath(null);
  // Closed, a page opens at full height again.
  const closedPages = (Object.keys(pageSnaps) as Layer[]).filter((layer) => !liveLayers.includes(layer) && !leaving(layer));
  if (closedPages.length)
    setPageSnaps(Object.fromEntries(Object.entries(pageSnaps).filter(([layer]) => !closedPages.includes(layer as Layer))));
  // The station's panel keeps it while sliding away.
  const [panelPick, setPanelPick] = useState(transit.pick);
  if (transit.pick && transit.pick !== panelPick) setPanelPick(transit.pick);
  if (!transit.pick && !leaving("transit") && panelPick) setPanelPick(null);
  // Its step's address: the project's where it's a project's page, for what
  // is copied, loaded anew or come back to after logging in to be that.
  const pickPath = !pickShown ? null : stretchProject ? projectHref(stretchProject.id, stretchProject.slug) : section === "suggestions" ? "/forslag" : mapPath;
  const pickPathNow = useRef(pickPath);
  const syncPickPath = useCallback(() => {
    const path = pickPathNow.current;
    if (!path || !window.history.state?.station || steppingBack.current) return;
    if (window.location.pathname !== path) replaceUrl(withSearch(path));
  }, [withSearch]);
  useEffect(() => {
    pickPathNow.current = pickPath;
    syncPickPath();
    // Another picked writes its step anew, one of the same project's too.
  }, [pickPath, transitPick, syncPickPath]);
  // The project's page once its code is in: it loads ahead while the page
  // is idle. Until then, or if it won't load, the stretch has a panel of
  // its own, which lists the project.
  const panelProject = projectOfPick(panelPick);
  const [postLoaded, setPostLoaded] = useState(false);
  const wantsPost = Boolean(panelProject) && !postPart.loaded;
  useEffect(() => {
    if (!wantsPost) return;
    let live = true;
    void postPart.load().then(() => live && setPostLoaded(true), () => {});
    return () => {
      live = false;
    };
  }, [wantsPost]);
  const pageOfPick = postPart.loaded || postLoaded ? panelProject : undefined;
  // A street's panel keeps it while sliding away.
  const [panelStreet, setPanelStreet] = useState(streets.pick);
  if (streets.pick && streets.pick !== panelStreet) setPanelStreet(streets.pick);
  if (!streets.pick && !leaving("street") && panelStreet) setPanelStreet(null);
  // The places any project is in, for a view with none in it.
  const placesWithProjects = useMemo(
    () => new Set([...placesOf.values()].flat()),
    [placesOf],
  );
  function projectsInView(view: MapViewChange) {
    return projects.filter((project) => projectInBounds(project, view.bounds));
  }
  /** The map has settled on a view: the place follows it, and the list the place. */
  function onMapView(view: MapViewChange) {
    mapGesture.current = false;
    mapViewRef.current = view;
    // On desktop the place is named from what the sidebar leaves in sight,
    // so it stays as it is when a collapsed sidebar comes back.
    const shown = isMobile
      ? projectsInView(view)
      : projects.filter((project) => projectInBounds(project, listBoundsOf(view)));
    // On phones the list was folded out of sight while the map moved, so
    // a new place lands a frame or two later as well: rendered at the
    // gesture's end with the map's own redraw, it held up that frame.
    setAtMe(roundMe());
    if (isMobile) startTransition(() => followPlace(view, shown));
    else followPlace(view, shown);
    syncSoon();
  }
  /**
   * What of a view the place is named from. On phones what the folded list
   * leaves in sight, at every height, so raising the list over the map
   * leaves the place as it is. On desktop what the sidebar leaves in sight,
   * collapsed too.
   */
  function listBoundsOf(view: MapViewChange) {
    if (!mapApi.current) return view.bounds;
    if (isMobile) return mapApi.current.boundsAbove(compactMapInset);
    return mapApi.current.boundsAbove(0, sidebarCover());
  }
  /** Beside the map, "Velg sted" names the place the view shows. */
  function followPlace(view: MapViewChange, shown?: ListProject[]) {
    // An open project's framing is passing. Under the full drawer the map
    // is out of sight, as it is in Lesemodus, where "Sted" is the list's.
    if (postView.current || readingRef.current) return;
    if (isMobile && snapRef.current === 1) return;
    const previousZoom = lastZoom.current ?? view.zoom;
    lastZoom.current = view.zoom;
    const name = (named: string) => {
      setPlace(named);
      setPlaceZoomedIn(zoomedIntoPlace(named, listBoundsOf(view)));
    };
    const hold = placeHold.current;
    if (hold && Date.now() < hold.until) return name(hold.name);
    placeHold.current = null;
    shown ??= projectsInView(view);
    const inView = shown.map((project) => placesOf.get(project.id) ?? []);
    name(
      placeInView(inView, view.zoom, place, previousZoom, {
        center: view.center,
        withProjects: placesWithProjects,
      }),
    );
  }
  // The drawer's height changes what of the map is in sight, and so the
  // place "Sted" names, read from what the folded drawer leaves in sight
  // (see `listBoundsOf`). Under the full drawer the map is out of sight:
  // the place stays as it was.
  // Folded by a pan, it waits for the pan to settle, which reports the view
  // anyway: named in the frames after the fold, it held up the fold's start.
  const placeUnderDrawer = useEffectEvent(() => {
    if (snapRef.current === snapPoint) return;
    snapRef.current = snapPoint;
    if (!postId && snapPoint !== 1) backToFullList.current = false;
    const view = mapViewRef.current;
    if (!view || !mapApi.current || snapPoint === 1 || mapGesture.current)
      return;
    onMapView({
      ...view,
      bounds: mapApi.current.boundsAbove(mapInset.current),
    });
  });
  useEffect(() => placeUnderDrawer(), [snapPoint]);
  // Folded down, the list shows only its filters: a list left scrolled, as a
  // wheel that unfolds it can leave it, would show rows there instead and
  // take the next swipe up from the drawer. Only a list marked scrolled is
  // (see `useScrolledMark`): scrolling lays the page out there and then,
  // which held up the first frame of a pan folding it.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (
      isMobile &&
      snapPoint === compactSnapPoint &&
      list?.hasAttribute("data-scrolled")
    )
      list.scrollTo({ top: 0 });
  }, [isMobile, snapPoint]);
  /**
   * Moves the map to a place, or out to Norway for none. On phones the list
   * keeps the height it had, but comes down from the full one.
   */
  function goToPlace(name: string) {
    setPlace(name);
    // Another list, from its top.
    listRef.current?.scrollTo({ top: 0 });
    const found = placeExtent(name);
    placeHold.current = { name: found ? name : "", until: Date.now() + 1500 };
    // On phones the list keeps its height, but comes down from the full one
    // so the map shows; the place is framed above where it comes to rest.
    if (isMobile) {
      const point =
        snapPoint === compactSnapPoint ? compactSnapPoint : middleSnapPoint;
      setSnapPoint(point);
      mapInset.current = listMapInset(point);
    }
    if (found) withMap((api) => api.fit(extentPoints(found), { maxZoom: 14 }));
    else withMap((api) => api.showNorway());
  }
  const pickPlaceLatest = useRef(goToPlace);
  const placeLatest = useRef({ place, zoomedIn: placeZoomedIn });
  useLayoutEffect(() => {
    pickPlaceLatest.current = goToPlace;
    placeLatest.current = { place, zoomedIn: placeZoomedIn };
  });
  // The place the map is in, zoomed in there, frames all of it again;
  // otherwise it's where the map is already.
  const choosePlace = useCallback((name: string) => {
    if (name !== herePlaceValue) return pickPlaceLatest.current(name);
    const { place, zoomedIn } = placeLatest.current;
    if (zoomedIn) pickPlaceLatest.current(place);
  }, []);
  /**
   * Lesemodus has no map to go to a point on: the place it lies in, its city
   * or its county, narrows the list, or, from the search (`open`), opens as
   * a place picked there does.
   */
  function showPlaceOf(point: Point, open: boolean) {
    const name = placesAt(point).find((name) => placesWithProjects.has(name));
    if (!name) return notify("Ingen prosjekter i nærheten.", { info: true });
    goToPlace(name);
    if (open) openEntry(placeHref(name), false);
  }
  // "Nær meg": the map about 10 km round where one is, the place no
  // filter (Norge) until the view names one.
  const [locating, setLocating] = useState(false);
  /**
   * The map `reach` km round a point, with no place filter (Norge): the
   * view names the place it comes to, and the list holds what's there.
   * Where one is ("Nær meg"), or a place only Kartverket knows (Jessheim).
   */
  function frameAround(
    [latitude, longitude]: Point,
    reach: number,
    /** Marks the point as where the reader is. */
    here = false,
  ) {
    setPlace("");
    listRef.current?.scrollTo({ top: 0 });
    placeHold.current = null;
    if (isMobile) {
      const point =
        snapPoint === compactSnapPoint ? compactSnapPoint : middleSnapPoint;
      setSnapPoint(point);
      mapInset.current = listMapInset(point);
    }
    const lat = reach / 111.32;
    const lng = lat / Math.cos((latitude * Math.PI) / 180);
    withMap((api) => {
      if (here) api.markPosition([latitude, longitude]);
      api.fit(
        [
          [latitude - lat, longitude - lng],
          [latitude - lat, longitude + lng],
          [latitude + lat, longitude - lng],
          [latitude + lat, longitude + lng],
        ],
        { maxZoom: 14 },
      );
    });
  }
  function locate(searched = false, reach = isMobile ? nearMeReachPhone : nearMeReach) {
    const failed = () => {
      setLocating(false);
      notify("Fikk ikke tilgang til posisjonen din.", { error: true });
    };
    if (!("geolocation" in navigator)) return failed();
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      ({ coords: { latitude, longitude } }) => {
        setLocating(false);
        if (readingRef.current) return showPlaceOf([latitude, longitude], searched);
        // A dot where one is, so what's near reads against it.
        myPosition.current = [latitude, longitude];
        frameAround([latitude, longitude], reach, true);
      },
      failed,
      { timeout: 15000, maximumAge: 300000 },
    );
  }
  const myPosition = useRef<Point | null>(null);
  // Whether the map stands round it, as near as "Nær meg" puts it.
  const [atMe, setAtMe] = useState(false);
  /** The middle of the map in sight, over a phone's sheet and beside the sidebar, is where one is. */
  function roundMe() {
    const at = myPosition.current;
    if (!at || !mapApi.current) return false;
    const { south, west, north, east } = isMobile
      ? mapApi.current.boundsAbove(mapInset.current)
      : mapApi.current.boundsAbove(0, sidebarCover());
    const off = (value: number, low: number, high: number) => Math.abs((value - low) / (high - low) - 0.5);
    return off(at[0], south, north) < 0.08 && off(at[1], west, east) < 0.08;
  }
  // The arrow among the map's controls: the map round where one is, then,
  // pressed there, closer in, and out again.
  const locateClose = useRef(false);
  const onLocate = useEffectEvent(() => {
    if (locating) return;
    locateClose.current = atMe && !locateClose.current;
    // As the map moved by hand: closing a project doesn't take it back.
    onMapMove();
    locate(false, locateClose.current ? closeToMeReach : undefined);
  });
  const locateControl = useMemo(() => ({ busy: locating, here: atMe, onLocate: () => onLocate() }), [locating, atMe]);
  function onMapReady(api: MapApi) {
    mapApi.current = api;
    // Phones: the first view came before the map could say what of it the
    // folded list leaves in sight (see `listBoundsOf`).
    if (isMobile && mapViewRef.current) onMapView(mapViewRef.current);
    // A card hovered while the map loaded.
    api.highlight(hoveredId.current);
    // Asked for while it loaded: that, rather than the address's framing
    // (a linked project still opens, unframed).
    const asked = beforeMap.current;
    beforeMap.current = null;
    // First shown on leaving Lesemodus: what's open, framed, rather than
    // the address the page was opened on.
    if (mapLate.current) {
      mapLate.current = false;
      if (asked) return asked(api);
      if (postId) return enterPostView(postId, true);
      if (entryPath) frameEntry(entryPath);
      return;
    }
    if (asked) {
      if (initialProjectId) enterPostView(initialProjectId, false);
      return asked(api);
    }
    // A linked entry, without a view of its own, frames its projects.
    if (initialEntry && !initial.view) return frameEntry(initialEntry);
    // A linked place, without a view of its own, frames the map; Norge
    // (`?sted=Norge`) all of Norway, whatever view was left last.
    if (!initial.view && !initialProjectId && (place || isNorway(initial.place)))
      return goToPlace(place);
    // A project link frames its project, unless the URL already places the map.
    if (initialProjectId) enterPostView(initialProjectId, !initial.view);
  }
  /**
   * On phones, a tap on the map closes what was picked on it (a station, a
   * street, a project) at once; a drag or a pinch folds it instead (see
   * `onMapGesture`). So does a tap on a project while its street is drawn
   * there, to see more of it, while it's edited, or where closing it would
   * bring what it was opened from (Lagret, the full list) over the map tapped
   * on; and on any other panel. Folded, those stay.
   */
  function onMapTap() {
    setSelectedId(topLayer === "entry" ? null : postId);
    if (isMobile && topLayer === "street") return streets.close();
    // A station's closes by itself (`closeOnMapTap`), but for edits under way.
    if (!panelOverMap || (topLayer === "transit" && !editingStretch)) return;
    if (topLayer !== "project" || postStreet || editingPost || coveredAfterPost()) foldPanel();
    else closePost();
  }
  /** Whether the map is out of sight once the open project closes. */
  function coveredAfterPost() {
    const under = liveLayers[liveLayers.indexOf("project") - 1];
    return (under ? layerPoint(under) : listPointAfterPost()) === 1;
  }
  /** Phones: the panel over the map, down to its header. */
  function foldPanel() {
    if (panelOverMap && topLayer && !isFolded(layerPoint(topLayer))) movePanel(topLayer, headerPoint);
  }
  /** Phones: the height a panel's sheet rests at. */
  function layerPoint(layer: Layer): DrawerSnapPoint {
    switch (layer) {
      case "project":
        return postPoint;
      case "entry":
        return entrySnap;
      case "profile":
        return profileSnap;
      case "account":
        return accountSnap;
      case "street":
        return streetSnap;
      case "transit":
        return (transit.pick ?? panelPick)?.kind === "vehicle" ? vehicleSnap : transitSnap;
      default:
        return pageSnaps[layer] ?? 1;
    }
  }
  /** Phones: moves a panel's sheet between its heights. */
  function movePanel(layer: Layer, point: DrawerSnapPoint) {
    if (point !== 1) uncoverMap(layer);
    switch (layer) {
      case "project":
        return movePost(point);
      case "entry":
        return setEntrySnap(point);
      case "profile":
        return setProfileSnap(point);
      case "account":
        return setAccountSnap(point);
      case "street":
        return setStreetSnap(point);
      case "transit":
        return (transit.pick ?? panelPick)?.kind === "vehicle" ? setVehicleSnap(point) : setTransitSnap(point);
      default:
        setPageSnaps((now) => ({ ...now, [layer]: point }));
    }
  }
  function movePost(point: DrawerSnapPoint) {
    if (!postId) return;
    if (point !== 1) uncoverMap("project");
    setPostSnap({ id: postId, point });
  }
  // The panels whose sheets have been lowered, the map under them seen to.
  const uncovered = useRef(new Set<Layer>());
  /**
   * Phones: the sheet on top is coming down. What it was opened over (the
   * list, Lagret, an entry) is put away, still covered, so the map alone is
   * behind it, framed on it if it's a project's; it comes back as the sheet
   * closes.
   */
  function uncoverMap(layer: Layer) {
    // Lesemodus has no map under it.
    if (reading || layer !== topLayer) return;
    if (layer === "project") framePostUnder();
    if (uncovered.current.has(layer)) return;
    const drawer = drawerOf(layer);
    // Caught on its way up, it covers nothing yet; see `onOpened`.
    if (drawer?.hasAttribute("data-settled")) putAwayUnder(layer, drawer);
  }
  function putAwayUnder(layer: Layer, drawer: HTMLElement) {
    uncovered.current.add(layer);
    drawerPart.loaded?.putAwayUnder(drawer);
  }
  /**
   * Phones: something being written lies folded over the map, a new project
   * or edits not yet saved: what's pressed on the map would take its place.
   * So would another stretch, in the panel of one whose project is edited.
   */
  function writingOverMap() {
    return isMobile && (editorOpen || editingStretch || Boolean(editsClose.current));
  }
  /**
   * Moved by hand while a project is open, the map stays where it was taken:
   * closing the project no longer returns it to where it was opened from. Nor
   * does closing any panel put the full list back over it.
   */
  function onMapMove() {
    if (isMobile && topLayer && snapPoint === 1) setSnapPoint(middleSnapPoint);
    if (!postView.current) return;
    postView.current.before = null;
    backToFullList.current = false;
  }
  /**
   * On phones, panning or zooming the map folds the sheet over it down out of
   * its way, a panel's or the list's.
   */
  function onMapGesture() {
    mapGesture.current = true;
    foldPanel();
    if (isMobile && !topLayer && snapPoint === middleSnapPoint)
      setSnapPoint(compactSnapPoint);
  }
  /** Frames projects on the part of the map the mobile drawer leaves open. */
  function fitProjects(list: ListProject[], bottom?: number) {
    withMap((api) =>
      api.fit(
        list.flatMap((project) => framePoints(project, projects)),
        { bottom, maxZoom: 14 },
      ),
    );
  }
  // A search chosen frames its hits, so a place's name takes the map there;
  // an open project keeps the map on itself.
  const hitsKey = needle
    ? `${needle}:${searchHits.map((project) => project.id).join()}`
    : "";
  const fitHits = useEffectEvent(() => {
    if (!needle || postView.current) return;
    const bottom = isMobile ? middleMapInset() : undefined;
    // A place's name frames the place, projects in it or not.
    const named = places.find((candidate) => fold(candidate.name) === fold(needle));
    const extent = named && placeExtent(named.name);
    if (extent)
      return withMap((api) => api.fit(extentPoints(extent), { bottom, maxZoom: 14 }));
    if (searchHits.length) fitProjects(searchHits, bottom);
  });
  useEffect(() => {
    if (!hitsKey) return;
    // A beat, so the list comes down first on phones.
    const timer = window.setTimeout(fitHits, 60);
    return () => window.clearTimeout(timer);
  }, [hitsKey, hitsAsked]);

  /**
   * Phones: the height a project's drawer stands at: the middle one when
   * it rests over the map (folded counts), else the full one.
   */
  function projectHeight(id: string): DrawerSnapPoint {
    return pointOf(id) === 1 ? 1 : middleSnapPoint;
  }
  /**
   * Phones: the height a drawer opened from what's on top opens at. Over a
   * sheet at full height it takes the full height too, rather than covering
   * half of it; over one at the middle height, or the list, the middle one,
   * with what it shows on the map above it.
   */
  function openingHeight(): DrawerSnapPoint {
    return (topLayer === null ? snapPoint : layerPoint(topLayer)) === 1 ? 1 : middleSnapPoint;
  }
  /**
   * An entry beside the map, from a link to it or the search: over the
   * project it was opened from, in the place of the entry it was opened
   * from, or over the list. The one under the project on top comes back by
   * closing the project.
   */
  function openEntry(path: string, frame = true) {
    const ref = entryOfPath(path);
    if (!ref) return;
    // Its code not loaded yet (it loads ahead while the page is idle): it
    // opens once it has, as a project does.
    if (!entryParts.loaded) {
      void entryParts.load().then(
        () => openEntryLatest.current(path, frame),
        (error: unknown) => reloadForCode(error, withSearch(ref.path)),
      );
      return;
    }
    if (ref.path === entryPath && !profileName) {
      if (topLayer === "project" && !entryOverPost) closePost();
      return;
    }
    // Over the project it was opened from, or the one the entry it was
    // opened from was over.
    const over =
      topLayer === "project" ? postId : entryPath && entryOverPost ? postId : null;
    const scroll = keepPlace();
    if (topLayer !== "entry") rememberTrigger("entry");
    openUnderAnew(ref.path);
    const from = topLayer === "entry" && entryPath ? { id: entryPath, scroll } : null;
    window.history.pushState(
      { entryOverlay: true, entryOver: over, entryFrom: from, sectionBelow },
      "",
      withSearch(ref.path),
    );
    if (isMobile) setModal(null);
    setProfileName(null);
    // One on top keeps its height; one coming on top takes the height of
    // what it was opened from.
    if (topLayer !== "entry") setEntrySnap(openingHeight());
    setEntryPath(ref.path);
    setEntryFrom(from);
    setEntryArrival("push");
    setEntryOverPost(over !== null);
    if (!over && postId) setPostId(null);
    // Its projects, none of them picked out; the project under it is
    // again once it closes.
    setSelectedId(null);
    highlight(null);
    // Framed once its panel is drawn, from the entry it reads then.
    frameAsked.current = frame ? ref.path : null;
  }
  const frameOpened = useEffectEvent((found: Entry) => afterPaint(() => frameEntry(found.path, found)));
  useEffect(() => {
    const asked = frameAsked.current;
    if (!asked || entry?.path !== asked) return;
    frameAsked.current = null;
    frameOpened(entry);
  }, [entry]);
  /**
   * The scroll of the entry or project on top, kept in its step of the
   * history before a step on, for back to bring it back (see `EntryPanel`
   * and `ProjectPost`).
   */
  function keepPlace() {
    const scroller =
      topLayer === "entry" && entryPath
        ? document.querySelector(`[data-entry-path="${CSS.escape(entryPath)}"] [data-entry-scroll]`)
        : topLayer === "project" && postId
          ? document.querySelector(`[data-project-post="${CSS.escape(postId)}"] [data-project-scroll]`)
          : null;
    if (!scroller) return 0;
    const name = topLayer === "entry" ? "entryScroll" : "postScroll";
    window.history.replaceState({ ...window.history.state, [name]: scroller.scrollTop }, "");
    return scroller.scrollTop;
  }
  /**
   * Lesemodus on phones: a link to the page the one on top was opened from
   * opens that anew, from its top, rather than as it lies under it.
   */
  function openUnderAnew(id: string) {
    if (id !== postTrail.under?.id && id !== entryTrail.under?.id) return;
    scrollPage(id, 0);
    // An entry takes focus itself (`arrival`).
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLElement>(`[data-project-post="${CSS.escape(id)}"] #project-card-title`)
        ?.focus({ preventScroll: true }),
    );
  }
  /** Scrolls an open project's or entry's page, by its id or path. */
  function scrollPage(id: string, top: number) {
    const page = CSS.escape(id);
    document
      .querySelector(`:is([data-project-post="${page}"], [data-entry-path="${page}"]) [data-drawer-scroll]`)
      ?.scrollTo({ top, behavior: "instant" });
  }
  /** Frames an entry's projects (a place: the place) clear of its panel. */
  function frameEntry(path: string, known?: Entry) {
    const ref = known ? undefined : entryOfPath(path);
    const found = known ?? (ref && readEntry(ref, projects));
    if (!found || !gathers(found)) return;
    const bottom = isMobile ? middleMapInset() : undefined;
    const extent = found.kind === "place" ? placeExtent(found.place.name) : undefined;
    if (extent) withMap((api) => api.fit(extentPoints(extent), { bottom, maxZoom: 14 }));
    else if (found.projects.length) fitProjects(found.projects, bottom);
  }
  /** Back to what the entry was opened over: the list, or a project. */
  function closeEntry() {
    if (window.history.state?.entryOverlay) return stepBack();
    // Opened by its link: the list, or the project under it, as it is.
    const under = entryOverPost ? postId : null;
    setEntryPath(null);
    setEntryOverPost(false);
    window.history.replaceState(
      {},
      "",
      withSearch(under ? pathOf(under) : suggestionsOpen ? "/forslag" : mapPath),
    );
  }
  const onOpenEntry = useEffectEvent((event: MouseEvent) => {
    // Links opening an entry or a project, in the explorer's panels, open
    // them beside the map; a click the page handled, or one asking for a
    // new tab or window, is the browser's.
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
    if (!(link instanceof HTMLAnchorElement) || link.hasAttribute("download")) return;
    if (link.target && link.target !== "_self") return;
    // Phones: the list's sheet and the panels' lie beside the root.
    if (!rootRef.current?.contains(link) && !link.closest("[data-sheet-layer]")) return;
    const url = new URL(link.href);
    if (url.origin !== window.location.origin) return;
    // The overview (an entry's trail in Lesemodus): what's open closes.
    if (url.pathname === mapPath && !url.search) {
      event.preventDefault();
      return showOverview();
    }
    const ref = entryOfPath(url.pathname);
    if (ref) {
      event.preventDefault();
      return openEntry(ref.path);
    }
    const id = routeProjectId(url.pathname, projects);
    if (id && projects.some((project) => project.id === id)) {
      event.preventDefault();
      // The project already on top stays as it is.
      if (!(id === postId && topLayer === "project")) openPost(id);
    }
  });
  // A layout effect, so the listener is there in the commit that hydrates
  // the page.
  useLayoutEffect(() => {
    document.addEventListener("click", onOpenEntry);
    return () => document.removeEventListener("click", onOpenEntry);
  }, []);

  function showProfile(username: string) {
    if (username === profileName) return;
    keepPlace();
    if (!profileName) rememberTrigger("profile");
    window.history[profileName ? "replaceState" : "pushState"](
      {
        profileOverlay: true,
        profileOver: postId,
        entryBelow: entryPath,
        sectionBelow,
      },
      "",
      withSearch(profileHref(username)),
    );
    setModal(null);
    if (!profileName) setProfileSnap(openingHeight());
    setProfileName(username);
  }
  const onOpenProfile = useEffectEvent((event: Event) =>
    showProfile((event as CustomEvent<string>).detail),
  );
  // A layout effect, so the listener is there in the commit that hydrates
  // the page: a click just after hydration would otherwise go unanswered.
  useLayoutEffect(() => {
    window.addEventListener(openProfileEvent, onOpenProfile);
    return () => window.removeEventListener(openProfileEvent, onOpenProfile);
  }, []);
  // A project opened from another, such as a programme's section.
  const onOpenProject = useEffectEvent((event: Event) => {
    const { id, edit } = (event as CustomEvent<OpenProjectDetail>).detail;
    openPost(id, edit ? { edit } : undefined);
  });
  useLayoutEffect(() => {
    window.addEventListener(openProjectEvent, onOpenProject);
    return () => window.removeEventListener(openProjectEvent, onOpenProject);
  }, []);
  // Forslag's link, opened without an account: the list, and why not.
  const askForSuggestions = useEffectEvent(() => {
    replaceUrl(withSearch(mapPath));
    requireLogin("Du må være logget inn for å se forslag.");
  });
  useEffect(() => {
    if (initialPanel === "suggestions" && !user?.username) askForSuggestions();
    // Only for the page the explorer was opened on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Returns to the project or list the profile was opened over. */
  function closeProfile() {
    setProfileName(null);
    if (window.history.state?.profileOverlay) stepBack();
    else
      window.history.replaceState(
        {},
        "",
        withSearch(postId ? pathOf(postId) : mapPath),
      );
  }

  /** A profile's comment opens in the profile's place in history. */
  function openFromProfile(id: string, commentId: string) {
    const overlay = Boolean(window.history.state?.profileOverlay);
    setProfileName(null);
    if (id === postId && overlay) {
      setPostTarget({ commentId });
      return stepBack();
    }
    transit.close();
    window.history.replaceState(
      { projectOverlay: overlay, sectionBelow },
      "",
      withSearch(pathOf(id)),
    );
    setPostTarget({ commentId });
    setPostSnap(null);
    setPostId(id);
    setSelectedId(id);
    enterPostView(id);
  }

  // Mobile: the map controls sit on the popup of the drawer over the map,
  // just above its top edge, so whatever moves the drawer moves them too:
  // the list's, or a panel's resting at the middle height above it. Above
  // the middle stop, where the drawer would cover them, they fade out
  // instead of riding up.
  const {
    slot: controlsSlot,
    node: controlsSlotNode,
    follow: followDrawer,
  } = useControlsSlot();
  const panelSlot = usePanelSlots();
  // Touched, a project over an unseen map may be about to come down: the map
  // is brought to it ahead, once the page is idle, and has drawn it by then.
  const frameLatest = useRef(framePostUnder);
  useLayoutEffect(() => {
    frameLatest.current = framePostUnder;
  });
  useEffect(() => {
    if (!isMobile || !postId || reading) return;
    let timer = 0;
    const touched = () => {
      timer = window.setTimeout(() => {
        if (drawerOf("project")?.hasAttribute("data-settled")) frameLatest.current();
      }, 200);
    };
    document.addEventListener("pointerdown", touched, { once: true, passive: true });
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("pointerdown", touched);
    };
  }, [isMobile, postId, reading]);
  // Phones: a panel resting below its full height, the map above it.
  const topPoint = topLayer && layerPoint(topLayer);
  const panelOverMap = isMobile && topPoint !== null && topPoint !== 1;
  // Its own small sheet, where it's a vehicle's.
  const vehicleOverMap = panelOverMap && topLayer === "transit" && transit.pick?.kind === "vehicle";
  // What of the map's bottom a drawer covers, for framing and the list.
  const mapInset = useRef(compactMapInset);
  const listAtMiddle = isMobile && snapPoint === middleSnapPoint;
  const foldedLayer = panelOverMap && isFolded(topPoint) ? topLayer : null;
  useLayoutEffect(() => {
    mapInset.current = foldedLayer
      ? drawerInset(foldedLayer)
      : vehicleOverMap
        ? vehicleMapInset
        : panelOverMap || listAtMiddle
          ? middleMapInset()
          : compactMapInset;
  }, [panelOverMap, vehicleOverMap, foldedLayer, listAtMiddle]);
  const mobileMapInset = useCallback(() => mapInset.current, []);
  /** A project closed before the list came down to it leaves the list at the middle height all the same. */
  const listComesDown = () => meetPost.current || meetPending.current;
  /** Where the list comes to rest once the open project closes. */
  function listPointAfterPost() {
    if (backToFullList.current) return 1;
    return listComesDown() ? middleSnapPoint : snapPoint;
  }
  // What was put away under a panel comes back once that is gone. Another
  // panel in its place has the map as it had it.
  const liveKey = liveLayers.join();
  const liveBefore = useRef<Layer[]>([]);
  useLayoutEffect(() => {
    const live = liveKey ? (liveKey.split(",") as Layer[]) : [];
    const before = liveBefore.current;
    liveBefore.current = live;
    if (!isMobile) return uncovered.current.clear();
    const top = live.at(-1);
    const came = top !== undefined && !before.includes(top);
    const again = came && drawerOf(top);
    if (again) drawerPart.loaded?.showAgain(again);
    const gone = before.filter((layer) => !live.includes(layer) && uncovered.current.delete(layer)).at(-1);
    if (!gone) return;
    if (came) return void uncovered.current.add(top);
    drawerPart.loaded?.bringBack(
      [...document.querySelectorAll<HTMLElement>(`[data-panel-drawer="${gone}"]`)].at(-1),
      [...uncovered.current].flatMap((layer) => drawerOf(layer) ?? []),
    );
  }, [liveKey, isMobile]);
  useLayoutEffect(() => {
    if (postId) return;
    framedPost.current = null;
    if (!(backToFullList.current || listComesDown())) return;
    meetPost.current = false;
    meetPending.current = false;
    setSnapPoint(backToFullList.current ? 1 : middleSnapPoint);
  }, [postId]);

  function openPost(id: string, target: PostTarget = {}, overMap = false) {
    if (overMap && id !== postId && writingOverMap()) return;
    // Its code not loaded yet (it loads ahead while the page is idle): it
    // opens once it has, whole, rather than as an empty sheet that can't
    // take focus or Escape.
    if (!postPart.loaded) {
      void postPart.load().then(
        () => openLatest.current(id, target, overMap),
        // It didn't load (a deploy since the page came, or the network):
        // the project's page, loaded anew.
        (error: unknown) => reloadForCode(error, withSearch(pathOf(id))),
      );
      return;
    }
    // The project folded over the map, tapped on it: it unfolds.
    if (isMobile && overMap && id === postId && postPoint !== 1) {
      if (isFolded(postPoint)) movePost(editingPost ? 1 : middleSnapPoint);
      return;
    }
    // The project the entry on top was opened from: back to it.
    if (topLayer === "entry" && entryOverPost && id === postId) return closeEntry();
    // Pressed on the map while a profile is open: it takes the profile's
    // place, or, being what the profile was opened over, comes back.
    if (profileName && id === postId) {
      setPostTarget(target);
      return closeProfile();
    }
    // Opened anew, its street shows as at first.
    chooseStreet(id);
    // An entry stays under a project opened from it, or from one over it.
    const entryBelow =
      entryPath && (topLayer === "entry" || !entryOverPost) ? entryPath : null;
    if (entryPath && !entryBelow) setEntryPath(null);
    setEntryOverPost(false);
    setPostTarget(target);
    // It takes the place of a station's panel, or a street's.
    transit.close();
    streets.close();
    setPostSnap(isMobile && overMap ? { id, point: middleSnapPoint } : null);
    // Before the map moves, so closing returns to where it was.
    enterPostView(id, true, overMap);
    const project = projects.find((item) => item.id === id);
    if (isMobile && overMap) {
      // The full list comes down to the middle height behind it, and the map
      // centers the project above it.
      meetPost.current = snapPoint === 1;
      if (snapPoint === 1) backToFullList.current = true;
      framedPost.current = id;
      mapInset.current = middleMapInset();
      // Once the project's sheet is drawn, as on a desktop: the map steps
      // its flight on this thread, and rendering the project would hold up
      // its first frames.
      if (project) afterPaint(() => mapApi.current?.center(framePoints(project, projects)));
    }
    const trigger = document.activeElement;
    if (trigger instanceof HTMLElement || trigger instanceof SVGElement)
      projectTriggers.current.set(id, trigger);
    // On desktop the panel it was opened from stays under it.
    if (isMobile) setModal(null);
    setPostId(id);
    setPostFrom(null);
    setPostScroll(0);
    setSelectedId(id);
    highlight(null);
    if (profileName) {
      setProfileName(null);
      window.history.replaceState(
        { projectOverlay: Boolean(window.history.state?.profileOverlay), entryBelow, sectionBelow },
        "",
        withSearch(pathOf(id)),
      );
      return;
    }
    // Opened from the map over another project, it takes that one's place:
    // closing it goes back to what was under both.
    if (overMap && postId && topLayer === "project")
      replaceUrl(withSearch(pathOf(id)));
    else {
      const scroll = keepPlace();
      openUnderAnew(id);
      const from = topLayer === "project" && postId ? { id: postId, scroll } : null;
      setPostFrom(from);
      // A project just made takes its editor's place too.
      window.history[window.history.state?.editor ? "replaceState" : "pushState"](
        { projectOverlay: true, postFrom: from, entryBelow, sectionBelow },
        "",
        withSearch(pathOf(id)),
      );
    }
  }

  /**
   * The compact drawer hides the list, so focus returns to its handle.
   * `after` runs once the URL is back on the list.
   */
  function closePost(
    focusTrigger = !isMobile || reading || snapPoint !== compactSnapPoint,
    after?: () => void,
  ) {
    const state = window.history.state ?? {};
    // Lesemodus on phones: the project it was opened from lies under it,
    // and is the open one once the step back is taken (see `onPopState`).
    if (postTrail.under && state.projectOverlay) {
      afterPop.current = after ?? null;
      return stepBack();
    }
    setPostId(null);
    setSelectedId(null);
    const closed = postId;
    requestAnimationFrame(() => {
      const trigger = closed ? projectTriggers.current.get(closed) : undefined;
      if (closed) projectTriggers.current.delete(closed);
      if (trigger?.isConnected && focusTrigger)
        trigger.focus({ preventScroll: true });
      else if (isMobile)
        drawerHandleRef.current?.focus({ preventScroll: true });
    });
    if (state.projectOverlay) {
      // The history step leaves the map view as well (see onPopState).
      afterPop.current = after ?? null;
      stepBack();
    } else {
      window.history.replaceState(
        {},
        "",
        withSearch(
          entryPath && !entryOverPost ? entryPath : suggestionsOpen ? "/forslag" : mapPath,
        ),
      );
      leavePostView();
      after?.();
    }
  }

  /** Lesemodus on or off, kept for this browser. */
  const toggleReading = useCallback(() => {
    const next = !readingRef.current;
    // The button is another in each: from the keyboard, focus goes with it.
    const keyboard = keyboardFocused(document.activeElement);
    const toggle = () => {
      storeReading(next);
      setReading(next);
      highlight(null);
      if (keyboard)
        afterPaint(() =>
          [...document.querySelectorAll<HTMLElement>("[data-reading-toggle]")]
            .find((button) => !button.closest("[inert]"))
            ?.focus({ preventScroll: true }),
        );
    };
    // Lesemodus draws with the entries' code: it switches once that's in.
    if (next && !entryParts.loaded) void entryParts.load().then(toggle, () => {});
    else toggle();
  }, []);
  // The choice as it is now, not as it was when this page was made: one gone
  // back to is the browser's copy, and a tab beside it may have changed it.
  useEffect(() => {
    const follow = () => {
      if (readingStored() !== readingRef.current) toggleReading();
    };
    follow();
    const shown = (event: PageTransitionEvent) => {
      if (event.persisted) follow();
    };
    window.addEventListener("pageshow", shown);
    return () => window.removeEventListener("pageshow", shown);
  }, [toggleReading]);
  // Lesemodus: the keys that scroll a page scroll it, wherever focus is.
  useEffect(() => {
    if (!reading) return;
    const keys = (event: KeyboardEvent) => {
      if (!document.querySelector(overlaysOpen)) scrollPageByKey(event);
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, [reading]);
  const readingMode = useMemo(
    () => ({ reading, toggle: toggleReading }),
    [reading, toggleReading],
  );

  function toggleCollapsed() {
    storeCollapsed(sidebarMode !== "collapsed");
  }

  // Opening a project, from anywhere, remembers it and reads what is new on
  // it, and so does activity that arrives while it stays open.
  const readId = postId ?? stretchProject?.id;
  const openNews = readId ? news.get(readId) : undefined;
  useEffect(() => {
    if (readId && projects.some((project) => project.id === readId))
      void markSeen(readId);
  }, [readId, openNews, projects, markSeen]);

  // Saving shows at once; a failure puts it back and says so.
  function toggleSave(id: string) {
    if (
      !requireLogin("Du må være logget inn for å lagre prosjekter.", {
        type: "save",
        projectId: id,
      })
    )
      return;
    const exists = savedIds.has(id);
    void mutate({ action: "save", projectId: id, saved: !exists }).catch(
      (error) =>
        notify(errorMessage(error, "Kunne ikke lagre prosjektet."), {
          error: true,
        }),
    );
    const title =
      projects.find((project) => project.id === id)?.title || "Prosjektet";
    notify(exists ? `Fjernet ${title} fra lagrede` : `Lagret ${title}`, {
      undo: () => {
        void mutate({
          action: "save",
          projectId: id,
          saved: exists,
        }).catch((error) =>
          notify(errorMessage(error, "Kunne ikke angre endringen."), {
            error: true,
          }),
        );
      },
    });
  }

  // Back from logging in, what was asked for goes ahead.
  useEffect(() => {
    if (!user?.username) return;
    // The intent is kept in session storage, outside React.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (takeLoginIntent("suggest-project")) setEditorOpen(true);
    if (takeLoginIntent("account")) openProfile("settings");
    const follow = takeLoginIntent("follow");
    if (follow)
      void mutate({ action: "follow", place: follow.place, following: true }).catch((error) =>
        notify(errorMessage(error, `Kunne ikke følge ${follow.place}.`), { error: true }),
      );
    const save = takeLoginIntent("save");
    if (!save) return;
    void mutate({
      action: "save",
      projectId: save.projectId,
      saved: true,
    }).catch((error) =>
      notify(errorMessage(error, "Kunne ikke lagre prosjektet."), {
        error: true,
      }),
    );
    // An intent is consumed once when the account is ready.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, user?.username]);

  const statusChanged = !sameValues(status, defaultStatus);
  const filtersChanged = statusChanged || category.length > 0 || !!needle;
  function resetFilters() {
    setQuery("");
    setDraft("");
    setStatus(defaultStatus);
    setCategory([]);
  }

  function showList() {
    showSection(null);
    setSnapPoint(1);
  }

  /** Closes what's open over the list and its header pages, the history left to whoever asks. */
  function clearPanels() {
    keepPlace();
    leavePostView();
    setPostId(null);
    setSelectedId(null);
    setProfileName(null);
    setEntryPath(null);
    setEntryOverPost(false);
  }
  /**
   * A header page over the list: Lagret, Varsler, Brukere, Forslag, your
   * profile. What was open is a step back, as from anything opened; one
   * opened from another takes its place.
   */
  function openSection(next: SectionLayer) {
    if (editorOpen) {
      // A new project being written asks first.
      if (editorDirty.current?.()) return editorClose.current?.();
      setEditorOpen(false);
    }
    if (section !== next) rememberTrigger(next);
    const replaces = Boolean(window.history.state?.section) || Boolean(window.history.state?.editor);
    clearPanels();
    transit.close();
    window.history[replaces ? "replaceState" : "pushState"](
      { section: next },
      "",
      withSearch(next === "suggestions" ? "/forslag" : mapPath),
    );
    showSection(next);
  }
  /** Back to what the header page was opened from. */
  function closeSection() {
    if (window.history.state?.section) return stepBack();
    showSection(null);
    if (window.location.pathname === "/forslag")
      window.history.replaceState({}, "", withSearch(mapPath));
  }

  /**
   * The logo's link: the list afresh, over all of Norway. What was open
   * (a project, an entry) stays a step back in history.
   */
  /** The list again, all that's open closed, the filters as they are. */
  function showOverview() {
    if (!(postId || entryPath || profileName || section)) return;
    postView.current = null;
    clearPanels();
    window.history.pushState({}, "", withSearch(mapPath));
    showList();
  }
  function goHome(event: ReactMouseEvent) {
    event.preventDefault();
    resetFilters();
    if (postId || entryPath || profileName || section) {
      postView.current = null;
      clearPanels();
      window.history.pushState({}, "", withSearch(mapPath));
    }
    mapApi.current?.showNorway();
    showList();
  }
  const brand = (
    <Link
      className={cx(
        "group flex min-h-11 items-center whitespace-nowrap font-bold text-ink",
        "text-xl tracking-[-0.025em]",
        isMobile ? "gap-1.5" : "gap-2",
      )}
      href="/"
      aria-label="Planfri hjem"
      onClick={goHome}
    >
      {/* On desktop as tall as the toggle's wash and the log-in button. */}
      <BrandMark className={isMobile ? "size-6" : "size-8"} />
      <span>Planfri</span>
    </Link>
  );

  // Desktop: the logo alone after the toggle, as large and as far from it
  // as on the corner card collapsed (`brand`), so it stays put as the
  // sidebar folds. A hairline parts it from the search, as one parts the
  // search from the filters.
  const brandCell = (
    <>
      <Link
        className="group flex h-full shrink-0 items-center pr-3 pl-1.5"
        href="/"
        aria-label="Planfri hjem"
        data-tooltip="Planfri hjem"
        data-explorer-brand=""
        onClick={goHome}
      >
        <BrandMark className="size-8" />
      </Link>
      <span aria-hidden="true" className="h-5 w-px shrink-0 self-center bg-border" />
    </>
  );
  // The search's results as it's typed: what's typed, in quotes, for every
  // hit in the list; the places "Sted" offers; then the projects, best
  // first. Worked out as React gets to it, so typing never waits on them.
  const searchListId = useId();
  const typedSearch = useDeferredValue(draft).trim();
  // How many projects each place has, programmes left out as the places'
  // entries and the lists of them count: their sections are counted.
  const placeCounts = useMemo(() => {
    const programmes = new Set(
      projects.filter((project) => project.programme).map((project) => project.id),
    );
    const counts = new Map<string, number>();
    for (const [id, names] of placesOf)
      if (!programmes.has(id))
        for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
    return counts;
  }, [placesOf, projects]);
  // What the search reads is made once per list, when it's first asked for:
  // made as the page hydrated, it held the page and its map back by a
  // twentieth of a second on a phone, for a search nobody had begun. Made
  // ahead with the panels' code, so the first search doesn't wait either.
  const searched = timeTravel.projects;
  useEffect(() => {
    searchAhead = [() => entryNames(projects), () => searchIndex(searched)];
  }, [projects, searched]);
  // The lists of entries, for the search: what each is called and holds,
  // Planer once any project names a plan.
  const entryLists = useMemo(() => {
    const plansNamed = Boolean(toCome) || projects.some((project) => project.plans?.length);
    return [
      { label: "Alle steder", path: placesPath, words: "Alle steder fylker byer kommuner" },
      { label: "Alle kategorier", path: categoriesPath, words: "Alle kategorier typer vei bane bolig" },
      { label: "Alle utviklere", path: developersPath, words: "Alle utviklere utbyggere byggherrer" },
      ...(plansNamed
        ? [{ label: "Alle planer", path: plansPath, words: "Alle planer NTP nasjonal transportplan KVU" }]
        : []),
      { label: "Tall", path: figuresPath, words: "Tall statistikk budsjetter forsinkelser overskridelser" },
    ];
  }, [projects, toCome]);
  // The entries opened last in this tab, newest first, for the search to
  // offer with nothing typed.
  const recentEntries = useSyncExternalStore(subscribeRecent, readRecent, noRecent);
  useEffect(() => {
    if (entry && entryPath) recordRecent({ path: entry.path, label: entry.title, kind: entry.kind });
  }, [entry, entryPath]);
  // Places anywhere in Norway named as what's typed begins (Kartverket's,
  // through `api/steder`): a town no project names is still found, and the
  // map goes there. Asked a beat after typing stops; the browser keeps
  // each answer a day.
  const [farFound, setFarFound] = useState<{ query: string; places: FarPlace[] }>({
    query: "",
    places: [],
  });
  useEffect(() => {
    const query = typedSearch;
    if (!searchOpen || query.length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      fetch(`/api/steder?q=${encodeURIComponent(query)}`, { signal: controller.signal })
        .then((response) => (response.ok ? (response.json() as Promise<FarPlace[]>) : []))
        .then((places) => setFarFound({ query, places }))
        .catch(() => {});
    }, 150);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [searchOpen, typedSearch]);
  const searchOptions = useMemo((): SearchOption[] => {
    // Not begun: nothing's offered.
    if (!searchOpen && !typedSearch) return [];
    const placeOption = (name: string): SearchOption & { kind: "place" } => {
      const found = findPlace(name);
      return {
        kind: "place",
        key: `place:${name}`,
        value: name,
        label: name,
        note: found?.kind === "county" ? "Fylke" : (found?.county ?? "By"),
        count: placeCounts.get(name) ?? 0,
      };
    };
    const near: SearchOption = {
      kind: "place",
      key: "place:near",
      value: nearMeValue,
      label: "Nær meg",
      near: true,
    };
    const listOption = (list: (typeof entryLists)[number], group?: string): SearchOption => ({
      kind: "entry",
      key: `entry:${list.path}`,
      entry: "list",
      path: list.path,
      label: list.label,
      group,
    });
    // Nothing typed: the entries opened last (not the one open), then on
    // phones where one is and the places one goes to most; on desktop the
    // places and developers most projects name; then the lists.
    if (!typedSearch) {
      const recent = recentEntries
        .filter((item) => item.path !== entryPath)
        .slice(0, 3)
        .map((item): SearchOption => {
          const named = entryNames(projects).find((other) => other.path === item.path);
          return {
            kind: "entry",
            key: `recent:${item.path}`,
            entry:
              item.kind === "developer" || item.kind === "plan" || item.kind === "category" || item.kind === "place"
                ? item.kind
                : "list",
            path: item.path,
            label: item.label,
            note: recentNotes[item.kind] ?? "Oversikt",
            ...(item.kind === "category" && { category: item.label as Category }),
            ...(named && { count: named.count, logo: named.logo }),
            group: "Sist åpnet",
          };
        });
      const lists = entryLists.map((list) => listOption(list));
      if (isMobile) {
        const quick = mainCities
          .filter((name) => findPlace(name))
          .slice(0, 6);
        return [...recent, near, ...quick.map(placeOption), ...lists];
      }
      // Those under "Sist åpnet" once.
      const offered = new Set(recent.map((option) => (option.kind === "entry" ? option.path : "")));
      const places = [...placeCounts]
        .filter(([name]) => !offered.has(placeHref(name)))
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([name]): SearchOption => ({ ...placeOption(name), group: "Flest prosjekter" }));
      const developers = entryNames(projects)
        .filter((item) => item.kind === "developer" && !offered.has(item.path))
        .sort((a, b) => b.count - a.count)
        .slice(0, 3)
        .map(
          (item): SearchOption => ({
            kind: "entry",
            key: `top:${item.path}`,
            entry: "developer",
            path: item.path,
            label: item.name,
            note: item.note,
            count: item.count,
            logo: item.logo,
            group: "Flest prosjekter",
          }),
        );
      return [...recent, ...places, ...developers, ...lists];
    }
    const ownPlaces = searchNames(namesOfPlaces(), typedSearch)
      .slice(0, 4)
      .map((name): SearchOption =>
        name === "Nær meg"
          ? near
          : name === "Norge"
            ? { kind: "place", key: "place:", value: "", label: "Norge", note: "Hele landet" }
            : placeOption(name),
      );
    // Then Kartverket's, those the site doesn't know by name, five places
    // in all at most.
    const known = new Set(places.map(({ name }) => fold(name)));
    const farOnes =
      farFound.query === typedSearch
        ? farFound.places
            .filter((place) => !known.has(fold(place.name)))
            .slice(0, Math.max(0, 5 - ownPlaces.length))
            .map(
              (place): SearchOption => ({
                kind: "place",
                key: `far:${place.name}|${place.municipality}`,
                value: "",
                label: place.name,
                note: farPlaceNote(place),
                at: { center: place.center, reach: place.reach },
              }),
            )
        : [];
    const foundPlaces = [...ownPlaces, ...farOnes];
    // Entries (developers, plans and categories) by their names, as places
    // are, then the lists by what they're called and what they hold.
    const named = new Map<string, EntryName>();
    for (const item of entryNames(projects))
      if (!named.has(item.name)) named.set(item.name, item);
    // The best four, each kind under its heading: developers, plans, then categories.
    const kindOrder = ["developer", "plan", "category"];
    const foundEntries = searchNames([...named.keys()], typedSearch)
      .slice(0, 4)
      .sort((a, b) => kindOrder.indexOf(named.get(a)!.kind) - kindOrder.indexOf(named.get(b)!.kind))
      .map((name): SearchOption => {
        const item = named.get(name)!;
        return {
          kind: "entry",
          key: `entry:${item.path}`,
          entry: item.kind,
          path: item.path,
          label: item.name,
          note: item.note,
          count: item.count,
          logo: item.logo,
          ...(item.kind === "category" && { category: item.name as Category }),
        };
      });
    const foundLists = searchNames(entryLists.map((list) => list.words), typedSearch)
      .slice(0, 2)
      .map((words) => listOption(entryLists.find((item) => item.words === words)!));
    const hits = searchProjects(searchIndex(searched), typedSearch) ?? [];
    // What the list will hold: the hits its filters let through.
    const shown = new Set(matching.map((project) => project.id));
    const all = hits.filter(({ item }) => shown.has(item.id)).length;
    return [
      ...foundPlaces,
      ...foundEntries,
      ...foundLists,
      ...hits.slice(0, 8).map(
        ({ item }): SearchOption => ({ kind: "project", key: item.id, project: item }),
      ),
      // More than the rows show: the way to all of them, as Enter is.
      ...(hits.length > 8 && all > 0
        ? [{ kind: "all", key: "all", count: all } satisfies SearchOption]
        : []),
    ];
  }, [searchOpen, typedSearch, isMobile, placeCounts, projects, searched, matching, entryLists, recentEntries, entryPath, farFound]);
  // Over the list (desktop) or the map (phones), while nothing else is:
  // with something typed, if only to say nothing matches it.
  const resultsShown =
    searchOpen &&
    // Lesemodus's search is in the top bar, over whatever is open; beside
    // the map, one opened over an entry has a sheet of its own.
    (liveLayers.length === 0 || reading || searchOver) &&
    (typedSearch !== "" || searchOptions.length > 0);
  const activeIndex =
    searchActive < 0 ? -1 : Math.min(searchActive, searchOptions.length - 1);
  const activeOption = resultsShown ? searchOptions[activeIndex] : undefined;
  const activeProjectId =
    activeOption?.kind === "project" ? activeOption.project.id : null;
  function openSearchResults() {
    void searchPart.load().catch(() => {});
    if (searchOpen) return;
    if (vehicleOverMap) transit.close();
    setSearchOpen(true);
    setSearchActive(-1);
  }
  /**
   * Phones: the search's sheet rises from the dock, its field focused within
   * the tap, for the keyboard to come up with it. The field is as wide as
   * the dock's as it sets off, and grows into what the dock's buttons leave.
   */
  function openSearchSheet() {
    // Not under a panel, but for a vehicle's small sheet, which it closes.
    if (!reading && topLayer && !vehicleOverMap) return;
    if (searchOpen) return searchRef.current?.focus({ preventScroll: true });
    flushSync(openSearchResults);
    const [dock, field] = [dockFieldRef.current, searchFieldRef.current];
    if (dock && field)
      field.style.setProperty(
        "--dock-grows",
        `${Math.max(0, Math.round(field.getBoundingClientRect().right - dock.getBoundingClientRect().right))}px`,
      );
    if (searchRef.current) focusInPlace(searchRef.current);
  }
  useLayoutEffect(() => {
    raiseSearch.current = openSearchSheet;
  });
  function typeSearch(text: string) {
    setDrafted(({ set }) => ({ draft: text, set }));
    setSearchActive(-1);
    // Emptied, there's no search.
    if (!text.trim()) setQuery("");
    openSearchResults();
  }
  function clearSearch() {
    setDraft("");
    setQuery("");
    setSearchActive(-1);
  }
  /**
   * The results close. On phones the list is where it was under the search's
   * sheet, or, with `show`, goes to the middle height to show what was found.
   */
  function closeSearch(show = false) {
    setSearchOpen(false);
    setSearchOver(false);
    const keyboard = keyboardFocused(document.activeElement);
    if (document.activeElement === searchRef.current) searchRef.current?.blur();
    if (!isMobile) return;
    if (show) setSnapPoint(middleSnapPoint);
    // From the keyboard, back on what opened it.
    // Once the dock is in reach again.
    else if (keyboard) requestAnimationFrame(() => dockFieldRef.current?.focus({ preventScroll: true }));
  }
  /**
   * The results closed without a search: what's typed goes back to the
   * search the list shows. (Leaving the field, as panning the map does,
   * keeps them open.)
   */
  function cancelSearch() {
    setDraft(query);
    backToEntry();
    closeSearch();
  }
  /** From the keyboard, the search over a panel gives focus back to an entry's Søk, or the panel's title. */
  function backToEntry() {
    if (!searchOver || !keyboardFocused(document.activeElement)) return;
    afterPaint(() => {
      const panel = [...document.querySelectorAll("[data-sidebar-layer]:not([inert])")].at(-1);
      (panel?.querySelector<HTMLElement>("[data-entry-search]") ?? panel?.querySelector<HTMLElement>("h1[tabindex]"))
        ?.focus({ preventScroll: true });
    });
  }
  /** ✕: the search emptied, and its results closed. */
  function endSearch() {
    clearSearch();
    closeSearch();
    // The ✕ goes with what it emptied: from the keyboard, back in the field.
    if (keyboardFocused(document.activeElement)) searchRef.current?.focus({ preventScroll: true });
  }
  /** What's in the field now, which `draft` may be a letter or two behind. */
  const typedNow = () => searchRef.current?.value ?? draft;
  /** Enter: every hit, in the list from its top, framed on the map. */
  function searchAll() {
    const typed = typedNow();
    setQuery(typed);
    setHitsAsked((n) => n + 1);
    closeSearch(!!typed.trim());
    // Made over an entry, or in Lesemodus over anything: the list is under it.
    if (typed.trim() && topLayer) {
      postView.current = null;
      clearPanels();
      showSection(null);
      window.history.pushState({}, "", withSearch(mapPath));
    }
    listRef.current?.scrollTo({ top: 0 });
  }
  function chooseSearch(option: SearchOption) {
    if (option.kind === "all") return searchAll();
    if (option.kind === "entry") {
      // The entry beside the map; the list behind it as it was, but down
      // from the full height, so the entry's projects show above it.
      clearSearch();
      closeSearch(snapPoint === 1);
      openEntry(option.path);
      return;
    }
    if (option.kind === "place") {
      // As "Sted" does: the search goes, and the list follows the map
      // there; a place with projects opens its entry over it.
      clearSearch();
      closeSearch();
      if (option.value === nearMeValue) return locate(true);
      if (option.at)
        return reading ? showPlaceOf(option.at.center, true) : frameAround(option.at.center, option.at.reach);
      goToPlace(option.value);
      if (option.value && option.count) openEntry(placeHref(option.value), false);
      return;
    }
    // The project, over the list of what was found.
    setQuery(typedNow());
    closeSearch();
    openPost(option.project.id, {}, isMobile);
  }
  function searchKeys(event: ReactKeyboardEvent<HTMLInputElement>) {
    const count = searchOptions.length;
    if ((event.key === "ArrowDown" || event.key === "ArrowUp") && !searchOpen) {
      // Tabbed in, an arrow shows what it offers.
      event.preventDefault();
      openSearchResults();
    } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && resultsShown) {
      event.preventDefault();
      // Round the rows and back to the field (-1), where Enter searches.
      const step = event.key === "ArrowDown" ? 1 : -1;
      setSearchActive(((activeIndex + 1 + step + count + 1) % (count + 1)) - 1);
    } else if (event.key === "Enter") {
      // Enter that ends composing a character is the input method's.
      if (event.nativeEvent.isComposing) return;
      event.preventDefault();
      // The row the arrows are on, if any; else what's typed, every hit,
      // or where it names, when it names a place and no project.
      const current = typedSearch === typedNow().trim();
      // Of what's typed: with nothing typed, the places offered aren't asked for.
      const place = typedSearch ? searchOptions.find((option) => option.kind === "place") : undefined;
      if (activeOption && current) chooseSearch(activeOption);
      else if (
        current &&
        place &&
        !searchOptions.some((option) => option.kind === "project")
      )
        chooseSearch(place);
      else searchAll();
    } else if (event.key === "Escape") {
      // Empties it, then leaves it.
      event.preventDefault();
      event.stopPropagation();
      if (typedNow()) clearSearch();
      else {
        backToEntry();
        closeSearch();
      }
    }
  }
  // The field, the same on desktop and phones but for its look.
  const searchField = {
    ref: searchRef,
    id: "project-search",
    role: "combobox",
    enterKeyHint: "search",
    autoComplete: "off",
    autoCorrect: "off",
    autoCapitalize: "none",
    spellCheck: false,
    text: draft,
    set: draftSet,
    onType: typeSearch,
    "aria-label": "Søk etter prosjekt eller sted",
    "aria-autocomplete": "list",
    "aria-expanded": resultsShown,
    "aria-controls": resultsShown ? searchListId : undefined,
    "aria-activedescendant":
      resultsShown && activeIndex >= 0
        ? searchOptionId(searchListId, activeIndex)
        : undefined,
    onPointerDown: () => {
      lastKey.current = "";
    },
    onFocus: () => {
      if (lastKey.current !== "Tab") openSearchResults();
    },
    onKeyDown: searchKeys,
  } as const;
  const searchResults = (
    <SearchResults
      id={searchListId}
      options={searchOptions}
      active={activeIndex}
      query={typedSearch}
      toCome={Boolean(toCome)}
      mobile={isMobile}
      onChoose={chooseSearch}
      onActive={setSearchActive}
      // Read when the pointer moves, by when it is defined below.
      onHover={(id, hovering) => hoverCard(id, hovering)}
      // Phones: the keyboard goes down, to see more of them.
      onScrollStart={() => searchRef.current?.blur()}
      // Nothing found: the project it lacks, suggested where the map is.
      onSuggest={() => {
        endSearch();
        openEditorHere();
      }}
      suggestLabel={canModerate ? "Legg til prosjekt" : "Foreslå prosjekt"}
    />
  );
  // Desktop: the search, the start of the box it shares with the filters
  // and place in the sidebar's bar. Escape empties it, then leaves it.
  const desktopSearch = (
    <div
      className={cx(
        // The bar's free width, so it stays put as the place beside it
        // changes its name.
        "relative isolate flex h-full min-w-0 flex-1 cursor-text items-center gap-2 pl-3 text-ink",
        // Its own part of the bar, as tall as the buttons' washes: washed
        // faintly under the pointer, a step more while typing.
        "before:pointer-events-none before:absolute before:inset-x-1 before:inset-y-2 before:-z-10 before:rounded-lg",
        "not-focus-within:hover:before:bg-ink/[0.04] focus-within:before:bg-ink/[0.06]",
      )}
      data-search-field=""
      data-search-ui=""
      // A press around the words focuses them.
      onMouseDown={(event) => {
        if ((event.target as Element).closest("input, button")) return;
        event.preventDefault();
        lastKey.current = "";
        searchRef.current?.focus({ preventScroll: true });
      }}
    >
      <Search className="shrink-0 text-muted" size={16} aria-hidden="true" />
      <SearchInput
        {...searchField}
        // The placeholder drawn under the field, so a narrow sidebar can
        // shorten it to "Søk" (`narrow:` is a container query).
        empty={
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 right-0 left-[37px] flex items-center truncate text-ui text-muted"
            data-search-placeholder=""
          >
            <span className="truncate narrow:hidden">Søk prosjekt eller sted</span>
            <span className="hidden narrow:inline">Søk</span>
          </span>
        }
        className="h-full min-w-0 flex-1 border-0 bg-transparent p-0 text-ui text-ink outline-none shadow-none"
      />
      {!draft && !resultsShown && <SearchKey />}
      {/* While its results show, empty too: the way to close them (over
          an entry, its sheet's arrow is). */}
      {(draft || (resultsShown && !searchOver)) && (
        <button
          type="button"
          className={cx(tileCell, "h-full w-[38px] cursor-pointer")}
          aria-label={draft ? "Tøm søk" : "Lukk søk"}
          data-tooltip={draft ? "Tøm søk" : "Lukk søk"}
          onClick={endSearch}
        >
          {/* Smaller than the bar's washes, 4px clear of the field's own. */}
          <span className={cx(clearWash, "mr-1.5 rounded-md")}>
            <X size={16} aria-hidden="true" />
          </span>
        </button>
      )}
    </div>
  );
  // Category and status gather in one sheet (phones) or popover, behind
  // this button; on phones the sheet holds the search too.
  const filtersSet = statusChanged || category.length > 0;
  /** Undoes the filters, not the search, which has its own ✕. */
  function resetStatusAndCategory() {
    setStatus(defaultStatus);
    setCategory([]);
  }
  const filterButton = useMemo(
    () => (
    <button
      ref={filterButtonRef}
      type="button"
      className={
        isMobile
          ? // In the quick filters' row's end, before the order, muted as
            // it is.
            cx(
              "relative flex size-11 shrink-0 items-center justify-center [-webkit-tap-highlight-color:transparent]",
              filtersSet ? "text-ink" : "text-muted",
            )
          : // Before the sort at the end of the quick filters' row, as
            // tall as its wash, washed as it is under the pointer and open.
            cx(tileCell, "size-9 rounded-lg")
      }
      aria-label="Filtre"
      aria-haspopup="dialog"
      aria-expanded={!!filterSheetOpen}
      data-active={filtersSet || undefined}
      data-press=""
      data-tooltip={isMobile ? undefined : "Filtre"}
      {...(isMobile
        ? { onClick: () => setFilterSheetOpen(true) }
        : { popoverTarget: "project-filters" })}
    >
      {isMobile ? (
        <span className={cellWash}>
          <SlidersHorizontal size={18} aria-hidden="true" />
        </span>
      ) : (
        <span className={cellWashHeld}>
          <span className="relative flex">
            <SlidersHorizontal size={16} aria-hidden="true" />
            {filtersSet && (
              // Where the sort's is on its icon.
              <span
                aria-hidden="true"
                className="absolute -top-1 -right-1 size-2 box-content rounded-full border-[1.5px] border-surface bg-accent"
              />
            )}
          </span>
        </span>
      )}
      {isMobile && filtersSet && (
        <span
          aria-hidden="true"
          className="absolute top-2 right-2 size-2 box-content rounded-full border-[1.5px] border-surface bg-accent"
        />
      )}
    </button>
    ),
    [isMobile, filtersSet, filterSheetOpen],
  );
  // How projects stand in each place ("" for Norway), those the filters let
  // through, programmes left out as in `placeCounts`.
  const standings = useMemo(() => {
    const counts = new Map<string, Map<Status, number>>();
    const add = (name: string, status: Status) => {
      const of = counts.get(name) ?? new Map<Status, number>();
      counts.set(name, of.set(status, (of.get(status) ?? 0) + 1));
    };
    for (const project of matching) {
      if (project.programme) continue;
      add("", project.status);
      for (const name of placesOf.get(project.id) ?? []) add(name, project.status);
    }
    return new Map(
      [...counts].map(([name, of]) => [
        name,
        statusOrder.flatMap((status) => (of.has(status) ? [{ status, count: of.get(status)! }] : [])),
      ]),
    );
  }, [matching, placesOf]);
  // Zoomed in on a place ("Norge" for none), it leads, an arrow back out
  // to all of it after its name, rather than standing in its own spot.
  // Then Norway; then "Byer", the
  // main cities and the others with projects A–Å; then "Fylker", the
  // counties with projects, A–Å. On phones, two to a row.
  const placeOptions = useMemo(() => {
    const listed = new Set(
      projects.flatMap((project) => placesOf.get(project.id) ?? []),
    );
    if (place) listed.add(place);
    const here = place || "Norge";
    const count = (name: string) => standings.get(name)?.reduce((sum, { count }) => sum + count, 0) ?? 0;
    const elsewhere = (value: string) => !placeZoomedIn || value !== place;
    const section = (title: string, names: string[]) =>
      names.filter(elsewhere).map((name, index) => ({
        value: name,
        label: name,
        count: count(name),
        section: index === 0 ? title : undefined,
      }));
    const listedOf = (kind: "city" | "county") =>
      places
        .filter((item) => item.kind === kind && listed.has(item.name))
        .map(({ name }) => name)
        .filter((name) => !mainCities.includes(name))
        .sort(byPlaceName);
    return [
      ...(placeZoomedIn
        ? [
            {
              value: herePlaceValue,
              label: here,
              icon: <Undo2 size={16} aria-hidden="true" />,
              hint: `Vis hele ${here}`,
              count: count(place),
              // Beside Norway, unless it's that.
              wide: !place,
            },
          ]
        : []),
      ...(elsewhere("") ? [{ value: "", label: "Norge", count: count(""), wide: !placeZoomedIn }] : []),
      ...section("Byer", [...mainCities, ...listedOf("city")]),
      ...section("Fylker", listedOf("county")),
    ];
  }, [place, placeZoomedIn, placesOf, projects, standings]);
  // The same places as Norway drawn small, beside the list of them.
  const placePicture = useCallback(
    ({ over, onOver, onChoose }: ChoicePicture) => {
      const valueOf = (name: string) => (placeZoomedIn && name === place ? herePlaceValue : name);
      return (
        <PlacePicture
          names={placeOptions.map(({ value }) => (value === herePlaceValue ? place : value))}
          standings={standings}
          current={place}
          over={over === herePlaceValue ? place : over}
          onOver={(name) => onOver(name === null ? null : valueOf(name))}
          onChoose={(name) => onChoose(valueOf(name))}
        />
      );
    },
    [place, placeOptions, placeZoomedIn, standings],
  );
  // Every status shown is no filter; the last one shown can't be hidden.
  const statusValue = status.length ? status : statusOrder;
  // Phones: the place the list shows, ending the sheet's head across from
  // the logo, its chevron on the gutter.
  const mobilePlace = (
      <ChoiceSelect
        label="Sted"
        goTo
        current={placeZoomedIn ? herePlaceValue : place}
        value={place}
        triggerLabel={reading && locating ? "Finner deg …" : place || "Norge"}
        onChange={choosePlace}
        className={cx(inlineChoiceClasses, "-mr-2")}
        options={placeOptions}
        picture={placePicture}
        sheetColumns
      />
  );
  // Statuses first: their chips stay put as a category opens under them.
  const filterGroups = (
    <>
      <FilterGroup label="Status" compact={!isMobile}>
        <StatusFilter compact={!isMobile} value={statusValue} onChange={setStatus} />
      </FilterGroup>
      <FilterGroup label="Kategori" compact={!isMobile}>
        <CategoryFilter compact={!isMobile} value={category} onChange={setCategory} />
      </FilterGroup>
    </>
  );
  const filterSheet = filterSheetOpen && (
    <FilterSheet
      label="Filtre"
      title="Filtrer prosjekter"
      onClose={() => setFilterSheetOpen(false)}
      // Undoes the filters, not the search, which has its own ✕.
      onReset={filtersSet ? resetStatusAndCategory : undefined}
    >
      {filterGroups}
    </FilterSheet>
  );
  const filterPopover = (
    <FilterPopover
      id="project-filters"
      label="Filtre"
      anchor={filterButtonRef}
      onOpenChange={setFilterSheetOpen}
      // The search has its own field here, and stays.
      onReset={filtersSet ? resetStatusAndCategory : undefined}
    >
      {filterGroups}
    </FilterPopover>
  );

  const sortFilter = useMemo(
    () => isMobile ? (
    <ChoiceSelect
      label="Sorter prosjekter"
      value={sort}
      // Phones: its icon alone, after the filters at the end of the
      // quick filters' row, as they are.
      className={iconChoiceCell}
      icon={<ArrowDownUp size={18} aria-hidden="true" />}
      triggerDot={sort !== defaultSort}
      onChange={setSort}
      options={sortOptions}
    />
  ) : (
    <ChoiceSelect
      label="Sorter prosjekter"
      value={sort}
      className={rowSortClasses}
      menuAlign="end"
      icon={<ArrowDownUp size={16} />}
      triggerDot={sort !== defaultSort}
      onChange={setSort}
      options={sortOptions}
    />
  ), [isMobile, sort]);

  const placeFilter = (
    <ChoiceSelect
      label="Sted"
      smoothWidth
      goTo
      current={placeZoomedIn ? herePlaceValue : place}
      menuAlign="end"
      value={place}
      onChange={choosePlace}
      triggerLabel={reading && locating ? "Finner deg …" : place || "Norge"}
      className={placeTileClasses}
      options={placeOptions}
      picture={placePicture}
      sheetColumns
    />
  );

  const shown = toCome && !filtersChanged ? toCome.rows : listItems.length;
  const projectsWord = (count: number) =>
    count === 1 ? "prosjekt" : "prosjekter";
  // What the list holds, in words, for screen readers (desktop shows no
  // count: the rows say it): a search's hits, the projects in a Tidsreise
  // year, or the place's.
  const hitsLabel = shown === 0 ? "Ingen treff" : `${shown} treff`;
  const yearCount = `${yearListed.length} ${projectsWord(yearListed.length)}`;
  const yearLabel = `${yearCount} i ${timeTravel.year}`;
  const listCount = searching ? (
    <span role="status" aria-label={hitsLabel}>
      {hitsLabel}
    </span>
  ) : timeTravel.on ? (
    <span role="status" aria-label={yearLabel} data-year-count="">
      {yearCount}
    </span>
  ) : (
    <span role="status" aria-label={`${shown} ${projectsWord(shown)}`}>
      {`${shown} ${projectsWord(shown)}`}
    </span>
  );
  // Tidsreise: how many are done in its year, which pressed lists only
  // those; under the year's slider, on desktop.
  const opening = useMemo(
    () => (timeTravel.on ? yearListed.filter(rowOpens).length : 0),
    [rowOpens, timeTravel.on, yearListed],
  );
  const openingToggle = !isMobile && timeTravel.on && (opening > 0 || openingOnly) && (
    <button
      type="button"
      className={cx(
        "relative -mx-2 mb-1 inline-flex h-8 w-fit items-center rounded-lg px-2 text-ui",
        "hover:bg-ink/[0.05] hover:text-ink",
        openingOnly ? "bg-ink/[0.08] font-medium text-ink" : "text-muted",
      )}
      aria-pressed={openingOnly}
      aria-label={`${opening} åpner i ${timeTravel.year}`}
      data-year-opening=""
      onClick={() => timeTravel.setOpeningOnly(!openingOnly)}
    >
      {`${opening} åpner i ${timeTravel.year}`}
    </button>
  );
  // Only a search and filters can be undone, each by its own name; an
  // empty stretch of map has no action.
  const emptyActions = [
    needle && (
      <EmptyAction
        key="query"
        onClick={() => {
          // The button goes with the search it clears.
          if (keyboardFocused(document.activeElement)) searchRef.current?.focus({ preventScroll: true });
          clearSearch();
        }}
      >
        Tøm søket
      </EmptyAction>
    ),
    filtersSet && (
      <EmptyAction key="reset" onClick={resetStatusAndCategory}>
        Nullstill filtre
      </EmptyAction>
    ),
  ].filter(Boolean);
  // In Tidsreise a year may have none: that's no filter's doing.
  const nothingMatches =
    matching.length === 0 && !toCome && !savedOnly && !timeTravel.on;
  // Stable, so memoized cards skip re-rendering when the list changes.
  const openLatest = useRef(openPost);
  const openEntryLatest = useRef(openEntry);
  useLayoutEffect(() => {
    openLatest.current = openPost;
    openEntryLatest.current = openEntry;
  });
  const newsLatest = useRef(news);
  useLayoutEffect(() => {
    newsLatest.current = news;
  });
  // A card with something new opens at the oldest of it, unless it shows
  // an update or comment of its own to open at.
  const openCard = useCallback((id: string, target?: CardTarget) => {
    if (typeof target === "object") return openLatest.current(id, target);
    const section = target;
    const item = newsLatest.current.get(id);
    openLatest.current(id, section || !item?.first ? { section } : item.first);
  }, []);
  // The list's cards open at the middle height over the map, unless they
  // open at something further down, which needs the room.
  const openListCard = useCallback(
    (id: string, target?: CardTarget) => {
      if (target || newsLatest.current.get(id)?.first) openCard(id, target);
      else openLatest.current(id, {}, true);
    },
    [openCard],
  );
  const saveLatest = useRef(toggleSave);
  useLayoutEffect(() => {
    saveLatest.current = toggleSave;
  });
  const saveCard = useCallback((id: string) => saveLatest.current(id), []);
  // What the list shows, for "Last ned data", read as it downloads: the
  // menu doesn't render again with every key typed in the search.
  const downloadLatest = useRef<Partial<OpenDataFilters>>({});
  useLayoutEffect(() => {
    downloadLatest.current = { query, status, category, place: searching ? "" : place };
  });
  const downloadFilters = useCallback(() => downloadLatest.current, []);
  // The open project's, stable so it renders only with what it shows.
  const openPostLatest = useRef({ id: post?.id, panelClosing, closePost });
  useLayoutEffect(() => {
    openPostLatest.current = { id: post?.id, panelClosing, closePost };
  });
  const closeOpenPost = useCallback(() => {
    if (!openPostLatest.current.panelClosing) openPostLatest.current.closePost();
  }, []);
  const pickLatest = useRef(transit);
  useLayoutEffect(() => {
    pickLatest.current = transit;
  });
  // What was pressed on the transit layer, let go of.
  const closePick = useCallback(() => {
    const { pick, close } = pickLatest.current;
    if (!pick) return;
    if (window.history.state?.station) stepBack();
    else close();
  }, []);
  const saveOpenPost = useCallback(() => {
    const { id } = openPostLatest.current;
    if (id) saveLatest.current(id);
  }, []);
  // A project's full record, comments and cover, read ahead while a
  // pointer rests on its card, or as a finger comes down on it.
  const prefetchProject = usePrefetchProject();
  const prefetchLatest = useRef({ projects, timer: 0 });
  useLayoutEffect(() => {
    prefetchLatest.current.projects = projects;
  });
  const prefetchCard = useCallback((id: string, cover = true) => {
    const project = prefetchLatest.current.projects.find((item) => item.id === id);
    if (!project) return;
    prefetchProject(project);
    // And the page's code, should it be pressed before that has come ahead.
    void postPart.load().catch(() => {});
    if (cover && hasPhoto(project)) preloadPanelImage(project.image);
  }, [prefetchProject]);
  // Not its cover: a finger landing to scroll the list would fetch every
  // one it lands on.
  const touchCard = useCallback((id: string) => prefetchCard(id, false), [prefetchCard]);
  const hoverShown = useRef({ timer: 0, at: -Infinity });
  const hoverCard = useCallback((id: string, hovering: boolean) => {
    const current = hoveredId.current;
    // Moving within it.
    if (hovering && current === id) return;
    hoveredId.current = hovering ? id : current === id ? null : current;
    // From one card to the next, the map is told once. In a run of them, as
    // the list scrolls under the pointer, it's told where that ends: each
    // was a redraw of the map, and of its tooltip, in the middle of a scroll.
    const shown = hoverShown.current;
    const running = hovering && performance.now() - shown.at < hoverRun;
    if (hovering) shown.at = performance.now();
    window.clearTimeout(shown.timer);
    shown.timer = window.setTimeout(() => mapApi.current?.highlight(hoveredId.current), running ? hoverRun : 0);
    const ahead = prefetchLatest.current;
    window.clearTimeout(ahead.timer);
    // Not every card a pointer sweeps over on its way.
    if (hovering) ahead.timer = window.setTimeout(() => prefetchCard(id), 150);
  }, [prefetchCard]);
  // The search's project the arrows or the pointer are on, on the map.
  useEffect(() => {
    if (!activeProjectId) return;
    hoverCard(activeProjectId, true);
    return () => hoverCard(activeProjectId, false);
  }, [activeProjectId, hoverCard]);
  // A project pointed at in a panel, such as a programme's section.
  useEffect(() => {
    const onHighlight = (event: Event) => {
      const { id, hovering } = (event as CustomEvent<{ id: string; hovering: boolean }>)
        .detail;
      hoverCard(id, hovering);
    };
    window.addEventListener(highlightProjectEvent, onHighlight);
    return () => window.removeEventListener(highlightProjectEvent, onHighlight);
  }, [hoverCard]);
  // Lesemodus's rows: a programme by its sections, which have timelines.
  const readingList = useMemo(
    () =>
      reading
        ? listItems.flatMap((project) => {
            const sections = project.programme ? sectionLists.get(project.id) : undefined;
            return sections?.length ? sections : [project];
          })
        : noProjects,
    [reading, listItems, sectionLists],
  );
  // "Ingen prosjekter her": the empty state stands in for the count.
  const nothingHere =
    !filtersChanged &&
    !toCome &&
    listItems.length === 0;
  // Memoized on what the cards show, so the list's rows are left alone by
  // the explorer's other renders (see `ListRows`).
  const renderCard = useCallback(
    (project: ListProject) => (
      <ProjectCard
        key={project.id}
        project={project}
        commentCount={activity[project.id]?.comments ?? 0}
        density={density}
        saved={savedIds.has(project.id)}
        sections={sectionLists.get(project.id)}
        news={news.get(project.id)}
        otherYear={timeTravel.on}
        onOpen={openListCard}
        onSave={saveCard}
        // Stable, as every callback here: a fresh one would render every row
        // with the explorer, a phone's sheet let go included.
        onHover={hoverCard}
        onPrefetch={touchCard}
      />
    ),
    [activity, density, savedIds, sectionLists, news, timeTravel.on, openListCard, saveCard, hoverCard, touchCard],
  );
  // Desktop: what collapses the sidebar and brings it back. One button over
  // the bar and the corner card alike, each leaving it a 44px square, so it
  // stays under the pointer, and keeps its focus, as one gives way to the other.
  const toggleLabel = collapsed ? "Vis prosjektlisten" : "Skjul prosjektlisten";
  // Lesemodus: in the toggle's place in the bar, the way back to the map.
  const readingExit = (
    <button
      type="button"
      className={cx(tileCell, "h-full")}
      data-reading-toggle=""
      data-press=""
      onClick={toggleReading}
    >
      <span className={cellWashLabel}>
        <MapIcon size={18} aria-hidden="true" />
        {readingLabel(true)}
      </span>
    </button>
  );
  const sidebarToggle = (
    <button
      type="button"
      className={cx(tileCell, "h-full w-11")}
      aria-label={toggleLabel}
      data-tooltip={toggleLabel}
      aria-expanded={!collapsed}
      data-tooltip-expanded=""
      aria-controls="project-panel"
      data-sidebar-toggle=""
      data-press=""
      inert={liveLayers.length > 0}
      aria-hidden={liveLayers.length > 0 || undefined}
      onClick={toggleCollapsed}
    >
      <span className={cellWash}>
        {collapsed ? (
          <PanelLeft size={18} aria-hidden="true" />
        ) : (
          <PanelLeftClose size={18} aria-hidden="true" />
        )}
      </span>
    </button>
  );
  // The page's heading, unless a project or profile has its own.
  const listHeading =
    postId || profileName ? (
      <h2 className="sr-only">Prosjekter</h2>
    ) : (
      <h1 className="sr-only">Prosjekter</h1>
    );
  // Phones: the list sheet's head, stuck at its top, the grip hung in the
  // room above it: the logo, as on desktop's corner card, and the place
  // the list shows at its end. The order and the filters end the quick
  // filters' row under it. No count: the rows and the map say how many.
  // The views are in the settings' drawer. Folded, it has faded out over
  // the dock, out of reach there.
  const listHead = (
    <div
      // The controls under the grip, clear of it: 6px down from the edge,
      // 2px over the head's foot.
      className="relative flex h-[calc(52px-var(--sheet-lip,0px))] shrink-0 items-end gap-x-3 px-4.5 pb-0.5"
      data-list-head=""
      inert={isFolded(snapPoint)}
    >
      {listHeading}
      <div className="flex h-11 shrink-0" data-explorer-brand="">
        {brand}
      </div>
      <section
        className="flex h-11 min-w-0 flex-1 items-center justify-end"
        aria-label="Filtrer prosjekter"
      >
        {mobilePlace}
      </section>
    </div>
  );
  // Phones: the search's sheet's field, at its top, and the way out of it.
  // Enter shows every hit in the list, and ✕ empties the field.
  const sheetSearch = (
    <>
      <div
        ref={searchFieldRef}
        className={cx(dockFieldFrame, "cursor-text")}
        data-search-field=""
        onClick={() => searchRef.current?.focus({ preventScroll: true })}
      >
        {/* Its fill in two, for it to grow out of the dock's: one as wide as
            that was, its end carried on by the other. */}
        <span aria-hidden="true" className={cx(dockFieldFill, "left-0 right-(--dock-grows,0px)")} />
        <span
          aria-hidden="true"
          className={cx(
            dockFieldFill,
            "right-0 w-1/2 transition-transform duration-450 ease-[cubic-bezier(0.22,1,0.36,1)]",
            "group-data-starting-style/drawer-popup:-translate-x-(--dock-grows,0px)",
          )}
        />
        <Search className="shrink-0 text-muted" size={18} aria-hidden="true" />
        <SearchInput
          {...searchField}
          // 16px, so iOS doesn't zoom; the placeholder a step smaller, as the dock's.
          className={cx("h-full min-w-0 flex-1 border-0 bg-transparent p-0 text-base text-ink outline-none shadow-none placeholder:truncate placeholder:text-sm placeholder:text-muted", sheetCaret)}
          placeholder="Søk prosjekt eller sted"
        />
        {draft && (
          <button
            type="button"
            className={cx(tileCell, "h-full w-11")}
            aria-label="Tøm søk"
            onClick={(event) => {
              event.stopPropagation();
              clearSearch();
              searchRef.current?.focus({ preventScroll: true });
            }}
          >
            <span className={cx(clearWash, "rounded-full")}>
              <X size={18} aria-hidden="true" />
            </span>
          </button>
        )}
      </div>
      <button type="button" className={cx(dockWord, "animate-lightbox-in")} onClick={cancelSearch}>
        Avbryt
      </button>
    </>
  );
  // The key to the status marks, and the status filter at a press: the
  // sidebar header's second line, or at the top of a phone's list.
  const anyListed = listItems.length > 0;
  const statusKey = useMemo(
    () => (
    <StatusKey
      value={status}
      onChange={setStatus}
      category={category}
      onCategory={setCategory}
      // Desktop: the list's first line, scrolling away with it, out to the
      // sheet's edges as the bar over it: the first chip in line with its
      // toggle's icon, the sort's wash 10px from the list's edge as the
      // place's over it, whatever the scrollbar (`-mx-gutter-bar`), the
      // chips scrolling out under the sheet's left edge; 4px up into the room under the bar's washes (`listUnderHeaderAndChips`).
      // Phones: made to fit the row.
      // Lesemodus: the first chip's edge and the sort's chevron on the
      // column's edges, as the list's text and its axis are.
      compact={isMobile}
      className={
        isMobile ? undefined : reading ? "-mt-1 -mr-2.5 pb-1.5" : "-mx-gutter-bar -mt-1 pb-1.5 pl-4"
      }
      // Phones: the filters and the order, as icons, at its end, the last
      // one's icon on the gutter.
      end={
        isMobile ? (
          <div className="-mr-2.5 flex shrink-0 items-center">
            {filterButton}
            {anyListed && sortFilter}
          </div>
        ) : (
          // Desktop: the filters' icon, then the order in words.
          <div className="flex shrink-0 items-center gap-0.5">
            {filterButton}
            {anyListed && sortFilter}
          </div>
        )
      }
    />
    ),
    [status, category, isMobile, reading, filterButton, sortFilter, anyListed],
  );
  // Desktop: the sheet's header, the bar: the toggle and the logo, then
  // the search across the rest, the filters and the place at its end,
  // hairlines between the three. It floats over the list, which scrolls on
  // under its blur (`useFloatingHeader`), the quick filters at its top.
  // Lesemodus (desktop): gone, empty, its search in the top bar
  // (`readingNav`), its filters and place over the list. Kept mounted, so
  // its height is measured again as it comes back.
  const readingDesktop = reading && !isMobile;
  const sidebarBar = (
    <header
      ref={sidebarHeader}
      className={cx(floatingHeader, "flex shrink-0 flex-col")}
      data-sidebar-header=""
      data-blur-header=""
      hidden={readingDesktop}
    >
      {!readingDesktop && (
      <>
      <EdgeBlur
        edge="top"
        data-list-fade="top"
        className="top-0 -z-1"
        style={{ bottom: -edgeReach }}
      />
      {listHeading}
      <div className="flex h-13 shrink-0 items-stretch px-1" data-sidebar-bar="">
        {/* Where the toggle stands, over the bar (`sidebarToggle`). */}
        <span aria-hidden="true" className="w-11 shrink-0" />
        {brandCell}
        <section
          className="flex min-w-0 flex-1 items-center"
          aria-label="Filtrer prosjekter"
        >
          {searchOver ? <span className="min-w-0 flex-1" /> : desktopSearch}
          {/* As far from the place's wash as the search's is on its other side. */}
          <span aria-hidden="true" className="mr-1 h-5 w-px shrink-0 bg-border" />
          {placeFilter}
        </section>
      </div>
      </>
      )}
    </header>
  );
  /**
   * The list's edges blur what runs on past them, as every sheet's do: in
   * full once a blur's reach or more is left that way, gone at that end.
   * On desktop the top is the header's (see `useFloatingHeader`), the bottom
   * the list's own; on phones, the top is the head's, stuck at the sheet's
   * top, and the dock stands on the bottom one (`DockBlur`).
   */
  function updateListFades() {
    const scroller = listRef.current;
    if (!scroller) return;
    const below =
      scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
    // Lesemodus (phones) has no blurs: a hairline under the head instead.
    const head = listTopFade.current?.parentElement;
    if (head && head.hasAttribute("data-scrolled") !== scroller.scrollTop > 0)
      head.toggleAttribute("data-scrolled", scroller.scrollTop > 0);
    if (reading) return;
    setEdgeIn(listTopFade.current, scroller.scrollTop / edgeReach);
    setOverBlur(listTopFade.current, scroller);
    setEdgeIn(listBottomFade.current, below / edgeReach);
  }
  const refreshListFades = useEffectEvent(updateListFades);
  // Resizing, and rows coming and going, change what's left.
  useLayoutEffect(() => {
    refreshListFades();
    const observer = new ResizeObserver(() => refreshListFades());
    if (listRef.current) observer.observe(listRef.current);
    if (listContentRef.current) observer.observe(listContentRef.current);
    return () => observer.disconnect();
  }, [isMobile, reading]);
  // Desktop: the quick filters lead the list.
  const listChips = !isMobile && !nothingHere;
  // Lesemodus (desktop): the list's heading, its filters and its place at
  // its end.
  const readingListHead = readingDesktop && (
    // The place's chevron on the column's edge: its wash and margin
    // (14px) past it.
    <div className="mt-2 -mr-3.5 flex h-11 items-center gap-1" data-reading-list-head="">
      <h1 className="min-w-0 flex-1 text-heading text-ink">Prosjekter</h1>
      {placeFilter}
    </div>
  );
  const readingHeadSticks = readingDesktop && listItems.length > 0;
  // On phones the header scrolls away with the rows.
  const projectResults = (header?: ReactNode) => (
    <section
      ref={listRef}
      data-drawer-scroll
      className={cx(
        "overflow-y-auto overscroll-contain",
        "group/list min-h-0 min-w-0 flex-1 bg-surface scroller max-md:bg-transparent",
        // Desktop: under the header floating over it. Phones: what it
        // scrolls to stops below the head stuck at its top.
        !isMobile &&
          (listChips
            ? listUnderHeaderAndChips
            : underHeader),
        // It starts just under the sheet's top (`--sheet-lip`).
        "max-md:mt-(--sheet-lip,0px) max-md:scroll-pt-14",
        // And what it scrolls to, clear of the dock.
        isMobile && !reading && "scroll-pb-18",
      )}
      aria-label="Prosjektliste"
      // Desktop: under the search's results, out of reach.
      inert={(!isMobile && resultsShown) || undefined}
      onScroll={updateListFades}
    >
      {header && (
        // Phones: the head stays at the sheet's top, as on desktop, the
        // rows passing under its blur.
        <div className="sticky top-0 z-20 isolate" data-list-header="" data-blur-header="">
          <EdgeBlur
            ref={listTopFade}
            edge="top"
            data-list-fade="top"
            className="top-[calc(-1*var(--sheet-lip,0px))] -z-1"
            corners={sheetEdgeCorners}
            style={{ bottom: -edgeReach }}
          />
          {header}
        </div>
      )}
      <div
        ref={listContentRef}
        className={cx(
          // At least as tall as the list, so on desktop "Foreslå prosjekt"
          // sits at the bottom however few rows there are. On phones it
          // follows the last row, as the drawer's height keeps changing.
          // Desktop: as far below its icons as their edge is beside them,
          // 7px under the button's 44px.
          "@container flex min-h-full flex-col max-md:px-4.5 max-md:pt-0 md:px-gutter-scroll",
          // Phones: its end scrolls clear of the dock over it.
          !isMobile ? "pb-1.75" : reading ? "pb-6" : "pb-18",
        )}
      >
        {/* Lesemodus: the way into the entries, over the projects, then
            the projects' heading with the filters and place at its end. */}
        {reading && !searching && <WikiIndex projects={projects} />}
        {/* Lesemodus: with projects, its heading, filters and chips stay
            over the cards with their axis (`ProjectTimelines`' head). */}
        {!readingHeadSticks && readingListHead}
        {listChips && !readingHeadSticks && statusKey}
        {isMobile ? filterSheet : filterPopover}
        {openingToggle}
        {!nothingHere && isMobile && statusKey}
        {/* Lesemodus has its index in its place. */}
        {!searching && !reading && !timeTravel.on && <WelcomeRow />}
        {!searching && !reading && timeTravel.past && <YearNetwork year={timeTravel.year} onShow={showInYear} />}
        {/* Desktop: what the list holds, for screen readers alone: the
            rows and the map say it to the eye. */}
        {!isMobile && <div className="sr-only">{listCount}</div>}
        {reading && listItems.length > 0 ? (
          // Lesemodus: each project a row with its timeline, as entries'
          // are, a programme by its sections, in the list's order.
          <ProjectTimelines
            projects={readingList}
            label="Prosjekter"
            sticky={!isMobile}
            head={
              readingHeadSticks ? (
                <>
                  {readingListHead}
                  {listChips && statusKey}
                </>
              ) : undefined
            }
          />
        ) : (
        <ListRows
          items={listItems}
          scroller={listRef}
          renderCard={renderCard}
          rowHeight={density === "expanded" ? 300 : 99}
          total={toCome && !filtersChanged ? toCome.rows : undefined}
          empty={
            toCome ? (
              <LoadingState className="py-10">Henter prosjektene …</LoadingState>
            ) : (
            // Fades in as the last rows fade out over it.
            <div className="animate-panel-fade-in">
                <EmptyState
                  level={2}
                  icon={
                    filtersChanged ? <Search size={24} /> : <MapPin size={24} />
                  }
                  title={
                    filtersChanged ? "Ingen treff" : "Ingen prosjekter her"
                  }
                >
                  {emptyActions}
                  {/* Nothing here at all: the way to add one sits under
                      it, centred, in place of the list's end. */}
                  {nothingHere && (
                    <EmptyAction
                      icon={<Plus size={16} aria-hidden="true" />}
                      onClick={() => openEditorHere()}
                    >
                      {canModerate ? "Legg til prosjekt" : "Foreslå prosjekt"}
                    </EmptyAction>
                  )}
                </EmptyState>
              </div>
            )
          }
        />
        )}
        {!nothingHere && (
          // Over the list's bottom blur, never blurred by it (under the
          // head's, at z-20).
          <div className="relative z-11 pt-3 md:mt-auto">
          {/* Beside the map, the way into the entries, at the list's end
              (Lesemodus has its index at the top). */}
          {!reading && (
            <ExploreLinks lists={entryLists} />
          )}
          <div className="flex items-center justify-between gap-x-3">
            {/* Pulled out by its padding, border and the plus's own inset, so
              the plus lines up with the rows' text. */}
            <button
              type="button"
              className={cx(quietAction, "-ml-3")}
              onClick={() => openEditorHere()}
            >
              <Plus size={16} aria-hidden="true" />
              {canModerate ? "Legg til prosjekt" : "Foreslå prosjekt"}
            </button>
            {/* Out of the way at the list's end: what the list shows, to
                download. Pulled out as the plus is, to end with the rows. */}
            <DataDownload
              mobile={isMobile}
              className={cx(quietAction, "-mr-3")}
              filters={downloadFilters}
            />
          </div>
          </div>
        )}
      </div>
      {!isMobile && (
        // More below: blurs out over the last stretch of scrolling.
        <div
          aria-hidden="true"
          className="pointer-events-none sticky bottom-0 z-10 h-0"
        >
          <EdgeBlur
            ref={listBottomFade}
            edge="bottom"
            data-list-fade="bottom"
            className="bottom-0 h-12"
          />
        </div>
      )}
    </section>
  );

  /** A project's page: the open one, or, not `live`, one under it or on its way out. */
  const projectPage = (post: ListProject, live = true) => (
    <Suspense fallback={postLoading}>
      <ProjectPost
        key={post.id}
        project={post}
        initialUpdateId={live ? postTarget.updateId : undefined}
        initialCommentId={live ? postTarget.commentId : undefined}
        initialSection={live ? postTarget.section : undefined}
        initialEdit={live ? postTarget.edit : undefined}
        initialResearch={live ? postTarget.research : undefined}
        initialScroll={live ? postScroll : postTrail.under?.scroll}
        closeOnEscape={live && !panelClosing && topLayer === "project" && !searchOver}
        closeRef={live ? editsClose : undefined}
        onEditing={live ? setEditingPost : undefined}
        onClose={closeOpenPost}
        mobile={isMobile}
        saved={savedIds.has(post.id)}
        onSave={saveOpenPost}
        onNotify={notify}
      />
    </Suspense>
  );

  // A stretch of track a project made: that project's page, what runs on
  // the stretch a tab of it.
  const { returned: pickReturned, setPointed, setHighlight, open: openPick, lines: transitLines } = transit;
  const pressedTrack = useMemo(
    () =>
      pageOfPick && panelPick?.kind === "section"
        ? {
            id: panelPick.id,
            returned: pickReturned,
            length: tracks?.lengthOf(pageOfPick.id) ?? null,
            trains: (
              <SectionTrains
                key={panelPick.id}
                section={panelPick}
                maker={pageOfPick}
                lines={transitLines}
                tracks={tracks}
                onProject={openFromPanel}
                onPointProject={setPointed}
                onHighlight={setHighlight}
                onOpen={openPick}
              />
            ),
          }
        : undefined,
    [pageOfPick, panelPick, pickReturned, tracks, transitLines, openFromPanel, setPointed, setHighlight, openPick],
  );
  const pageOfPickId = pageOfPick?.id;
  const savePick = useCallback(() => {
    if (pageOfPickId) saveCard(pageOfPickId);
  }, [pageOfPickId, saveCard]);
  const stretchPost = pageOfPick && pressedTrack && (
    <ProjectPost
      // Another stretch the same project made takes this one's place in it.
      key={pageOfPick.id}
      project={pageOfPick}
      track={pressedTrack}
      closeOnEscape={topLayer === "transit" && !searchOver}
      closeRef={stretchEdits}
      onEditing={setEditingStretch}
      onClose={closePick}
      mobile={isMobile}
      saved={savedIds.has(pageOfPick.id)}
      onSave={savePick}
      onNotify={notify}
    />
  );

  /**
   * Members suggest projects; moderators add them directly, optionally from
   * a head start. A draft in progress isn't replaced: closing it asks first.
   */
  function openEditor(
    draft?: Partial<Project>,
    view?: MapView,
    suggestionId?: string,
  ) {
    if (editorOpen) {
      // Without a head start, the open draft just stays.
      if (!draft && !view) return;
      if (editorDirty.current?.()) editorClose.current?.();
      else
        setEditorSeed(({ key }) => ({ key: key + 1, draft, view, suggestionId }));
      return;
    }
    setEditorSeed(({ key }) => ({ key: key + 1, draft, view, suggestionId }));
    if (
      canModerate ||
      requireLogin("Du må være logget inn for å foreslå prosjekter.", {
        type: "suggest-project",
      })
    ) {
      rememberTrigger("editor");
      // A step of its own, over what's open: back leaves it.
      window.history.pushState({ ...window.history.state, editor: true }, "", window.location.href);
      setEditorOpen(true);
    }
  }
  function closeEditor() {
    setEditorOpen(false);
    if (window.history.state?.editor) stepBack();
  }
  /** An agent's suggestion, saved as `projectId`: approved with it. */
  function resolveResearch(suggestionId: string, projectId: string) {
    apiRequest("/api/suggestions", {
      method: "POST",
      body: JSON.stringify({ action: "approve", id: suggestionId, projectId }),
    })
      .then(() => refresh())
      .catch((error) =>
        notify(errorMessage(error, "Kunne ikke godkjenne agentens forslag."), {
          error: true,
        }),
      );
  }
  /**
   * An agent's research, from Forslag: a new project opens in the editor
   * filled with it, to be drawn; a change opens its project in edit mode.
   */
  function openResearch(suggestionId: string, raw: string, projectId?: string) {
    // Its reader, which Forslag (a moderator's) has loaded already.
    void import("../lib/raw-input").then(({ readRawInput }) => {
      if (projectId) {
        openLatest.current(projectId, {
          edit: true,
          research: {
            raw,
            read: readRawInput,
            onSaved: () => resolveResearch(suggestionId, projectId),
          },
        });
        return;
      }
      const read = readRawInput(raw, blankProject, projects);
      openEditor("error" in read ? {} : read.patch, undefined, suggestionId);
    });
  }
  /** A new project starts where the map is, and in the place it shows. */
  function openEditorHere() {
    // Before the map has come, the view the page opened on.
    const view = mapViewRef.current ?? initial.view;
    if (!view) return openEditor();
    // Desktop: the middle of what the sidebar leaves in sight, where the
    // drawing map opens beside it, not the map's own middle under it.
    const shown =
      !isMobile && mapApi.current
        ? mapApi.current.boundsAbove(0, sidebarCover())
        : null;
    const center: [number, number] = shown
      ? [(shown.south + shown.north) / 2, (shown.west + shown.east) / 2]
      : view.center;
    const [city] = view.zoom >= 9 ? placesAt(center) : [];
    openEditor(city ? { city } : undefined, { center, zoom: view.zoom });
  }
  function openProfile(start: "profile" | "settings" = "profile") {
    // Desktop: settings are a dialog over the map, not a panel.
    if (start === "settings" && !isMobile) return setSettingsOpen(true);
    setAccountStart(({ n }) => ({ view: start, n: n + 1 }));
    // Phones: settings stand on their own, at the full height only.
    if (start === "settings") setAccountSnap(1);
    else if (modal !== "profile") setAccountSnap(middleSnapPoint);
    if (topLayer !== "account") openSection("account");
  }
  /** The account menu opens the saved projects. */
  function showSaved() {
    if (!requireLogin("Du må være logget inn for å se lagrede prosjekter."))
      return;
    openSection("saved");
  }
  function minimizeDrawer() {
    if (postId) closePost(false);
    else if (section) closeSection();
    setSnapPoint(compactSnapPoint);
  }

  function signedOut(everywhere = false) {
    setSignOutOpen(false);
    setSettingsOpen(false);
    if (section) closeSection();
    notify(everywhere ? "Du er logget ut på alle enheter" : "Du er logget ut");
  }
  function switchMemberView(on: boolean) {
    setMemberView(on);
    // The pending count and the like differ for a member: read them again.
    void refresh().catch(() => {});
    notify(
      on
        ? "Moderatormodus er av. Du ser appen som en vanlig bruker"
        : "Moderatormodus er på",
    );
  }
  const dark = useTheme() === "dark";
  // Phones: a button of the dock, its wash a ring round the avatar.
  // Desktop: the avatar and the name, a pill at the card's start, washed as
  // its buttons are and held so while its card is open.
  const profileButtonClass = isMobile
    ? cx(dockButton, "text-xs font-semibold")
    : cx(
        // `tileCell`, from its start.
        "group/cell relative flex h-full min-w-0 shrink-0 items-center justify-start text-xs font-semibold text-ink",
      );
  // Logging in is the account's one action signed out: filled in the
  // logo's green, rather than outlined so it doesn't echo the filter pills.
  // The button keeps the row's hit area around it.
  const loginButton = (
    <button
      type="button"
      className="group/login inline-flex h-full shrink-0 items-center justify-center"
      aria-label="Logg inn"
      aria-haspopup="dialog"
      data-login-button=""
      data-press=""
      onClick={() => openLogin()}
    >
      <span
        className={cx(
          // The logo's own tile (see `BrandMark`): its corner 23% of its
          // size, as the logo's.
          "inline-flex items-center bg-brand font-medium text-on-brand",
          "md:group-hover/login:bg-brand-strong",
          isMobile
            ? // The dock's end, as tall and round as its field.
              "mr-1 ml-1 h-10 rounded-full px-4 text-sm"
            : "ml-0.5 h-8 rounded-[calc(2rem*0.23)] px-3 text-body",
        )}
        data-login-pill=""
      >
        {/* Centred, a 15px label's baseline sits 2.25px above the 20px
            brand's; a pixel down meets it halfway, the capitals still
            close to centred in the pill. */}
        <span className={cx("inline-block whitespace-nowrap", !isMobile && "translate-y-px")}>
          Logg inn
        </span>
      </span>
    </button>
  );
  const profileButton = user?.username ? (
    <AccountMenu
      username={user.username}
      mobile={isMobile}
      triggerClassName={profileButtonClass}
      // On desktop the alerts and the queue have buttons of their own.
      triggerLabel={isMobile ? accountLabel(alerts) : "Konto"}
      trigger={
        !isMobile ? (
          // Washed under the pointer as the card's buttons are, 8px in from
          // the card's edges all round and rounded concentric with its
          // corner (14px less 8).
          <span className="inline-flex h-9 min-w-0 items-center gap-2 rounded-md pr-3 pl-1 group-hover/cell:bg-ink/[0.05] group-data-popup-open/cell:bg-ink/[0.05]">
            <ProfileAvatar
              name={user.username}
              className="size-7 text-xs"
            />
            <span className="truncate text-ui font-medium text-ink">
              {user.username}
            </span>
          </span>
        ) : (
        <span className="relative">
          <ProfileAvatar name={user.username} className="relative size-8 text-sm" />
          {alerts > 0 ? (
            <span className={alertsBadge} data-alerts-badge="">
              {alerts > 99 ? "99+" : alerts}
            </span>
          ) : (
            canModerate &&
            suggestions + checks > 0 && <span className={queueDot} />
          )}
        </span>
        )
      }
      queued={suggestions + checks}
      alerts={alerts}
      onAlerts={() => openSection("alerts")}
      onSuggestions={() => openSection("suggestions")}
      onUsers={() => openSection("users")}
      onProfile={() => openProfile()}
      onSaved={showSaved}
      onMemberView={switchMemberView}
      onSignOut={() => setSignOutOpen(true)}
    />
  ) : user ? (
    <button
      className={profileButtonClass}
      aria-label="Din profil"
      aria-haspopup="dialog"
      aria-expanded={modal === "profile"}
      data-press=""
      data-tooltip={isMobile ? undefined : "Din profil"}
      onClick={() => openProfile()}
    >
      <User size={18} />
    </button>
  ) : (
    loginButton
  );
  // Phones: settings stand in the dock after the search, before
  // the avatar or logging in, as on desktop's foot: a drawer with the
  // list's views, the map's legend, dark mode and Lesemodus, and signed
  // in, the way to every setting. The account's drawer keeps to the
  // account.
  const mobileSettings = isMobile && (
    <>
      <button
        type="button"
        className={dockButton}
        aria-label="Innstillinger"
        aria-haspopup="dialog"
        aria-expanded={settingsSheetOpen}
        data-press=""
        onClick={() => setSettingsSheetOpen(true)}
      >
        <Settings size={20} aria-hidden="true" />
      </button>
      {settingsSheetOpen && (
        <ActionSheet
          label="Innstillinger"
          actions={[
            // Lesemodus has one list, and no map to explain.
            ...(reading
              ? []
              : [
                  ...densityRows(density),
                  {
                    id: "legend",
                    label: "Tegnforklaring",
                    icon: <ListIcon size={20} />,
                    checked: legendShown,
                    onSelect: () => storeLegend(!legendShown),
                    keepsOpen: true,
                    divided: true,
                  },
                ]),
            {
              id: "theme",
              label: "Mørk modus",
              icon: <Moon size={20} />,
              checked: dark,
              onSelect: toggleTheme,
              keepsOpen: true,
            },
            ...readingRows(readingMode),
            ...(user?.username
              ? [
                  {
                    id: "settings",
                    label: "Innstillinger",
                    icon: <Settings size={20} />,
                    onSelect: () => openProfile("settings"),
                    divided: true,
                  },
                ]
              : []),
          ]}
          onClose={() => setSettingsSheetOpen(false)}
        />
      )}
    </>
  );
  // Phones: the dock, over the list's foot at every height, and all that
  // shows of it folded: what the list shows of a search, or the way to one,
  // then settings and the account. It stands still on the screen as the
  // list's sheet moves under it; in Lesemodus, a bar along the screen's foot.
  const dock = isMobile && (
    <div
      className={cx(
        "flex items-center",
        reading
          ? "pointer-events-auto fixed inset-x-0 bottom-0 z-[57] h-[calc(56px+env(safe-area-inset-bottom))] border-t border-border bg-surface pr-1 pl-4 pb-[env(safe-area-inset-bottom)]"
          : cx(
              // Its field 16px in from the screen's edges, whatever shape the
              // sheet it lies in has (globals.css), and clear of the grip in
              // the folded one.
              "pointer-events-auto absolute z-[802] h-11 pl-2",
              // Presses under it are its, not a row's.
              "before:absolute before:inset-x-0 before:top-full before:h-1.5",
            ),
      )}
      inert={(!reading && liveLayers.length > 0) || searchOpen}
      // Folded, a tap between its controls unfolds the list a step, as on the grip.
      onClick={(event) => {
        if (reading || !isFolded(snapPoint)) return;
        if ((event.target as Element).closest("button, a, input, dialog")) return;
        setSnapPoint(middleSnapPoint);
      }}
      data-drawer-dock=""
    >
      <div role="search" className="@container flex min-w-0 flex-1 items-center">
        <button
          ref={dockFieldRef}
          type="button"
          className={cx(dockFieldFrame, dockFieldPress)}
          aria-label={query ? `Søk etter prosjekt eller sted: ${query}` : "Søk etter prosjekt eller sted"}
          aria-haspopup="dialog"
          aria-expanded={searchOpen}
          onClick={openSearchSheet}
          data-dock-search=""
        >
          <span aria-hidden="true" className={cx(dockFieldFill, "inset-x-0")} data-dock-fill="" />
          {/* No room for it beside a search on the narrowest. */}
          <Search className={cx("shrink-0 text-muted", query && "@max-[10rem]:hidden")} size={18} aria-hidden="true" />
          <span className={cx("min-w-0 flex-1 truncate", query ? "pr-9 text-base text-ink" : "pr-3.5 text-sm text-muted")}>
            {query || (
              <>
                <span className="@max-[13rem]:hidden">Søk prosjekt eller sted</span>
                <span className="hidden @max-[13rem]:inline">Søk</span>
              </>
            )}
          </span>
        </button>
        {query && (
          <button
            type="button"
            className={cx(tileCell, "-ml-11 h-11 w-11")}
            aria-label="Tøm søk"
            onClick={() => {
              clearSearch();
              // It goes with what it emptied.
              if (keyboardFocused(document.activeElement)) dockFieldRef.current?.focus({ preventScroll: true });
            }}
          >
            <span className={cx(clearWash, "rounded-full")}>
              <X size={18} aria-hidden="true" />
            </span>
          </button>
        )}
      </div>
      <div
        // Settings, then the avatar or, signed out, logging in.
        // An avatar as far from the screen's side as from its foot (its
        // middle 36px in), where the card's corner turns round it.
        className={cx("flex h-11 shrink-0 items-stretch pl-1", user && !reading ? "pr-1.5" : "pr-1")}
        data-account-tile=""
      >
        {reading && (
          // The way back to the map, as the desktop bar's "Vis kartet".
          <button
            type="button"
            className={dockButton}
            aria-label={readingLabel(true)}
            data-reading-toggle=""
            data-press=""
            onClick={toggleReading}
          >
            <MapIcon size={20} aria-hidden="true" />
          </button>
        )}
        {mobileSettings}
        {profileButton}
      </div>
    </div>
  );
  // Desktop: the pill's buttons, icons alone at its end: what one saved,
  // one's alerts, and settings with dark mode. Signed out, settings alone.
  // Held washed while its dropdown is open, or, for Lagret, while it shows.
  // Sized as the bar's filters: a 42px cell filling the card's height, its
  // 36px wash centred in it.
  const pillButton = cx(
    tileCell,
    "h-full w-[42px] data-popup-open:[&>span:first-child]:bg-ink/[0.08]",
  );
  // Lagret and Varsler named beside their icons, unless the sidebar is
  // narrow: their wash takes the words in.
  const pillLabelled = cx(tileCell, "h-full min-w-[42px] data-popup-open:[&>span:first-child]:bg-ink/[0.08]");
  const alertsName = `Varsler${alerts > 0 ? ` (${alerts} ${alerts === 1 ? "nytt" : "nye"})` : ""}`;
  // Moderators: a shield with Moderatormodus, Forslag and Ettersyn (one
  // panel) and Brukere, marked while suggestions wait or projects need a
  // look.
  const queued = suggestions + checks;
  const queueName = `Moderator${queued > 0 ? ` (${queued})` : ""}`;
  const listViews = useMemo(() => ({ value: density, options: densityOptions, onChange: storeDensity }), [density]);
  const pillActions = (
    <div className="flex items-stretch" data-pill-actions="">
      {isModerator && (
        <ModeratorMenu
          triggerClassName={pillButton}
          triggerLabel={canModerate ? queueName : "Moderator"}
          trigger={
            <span
              className={cx(cellWash, "relative", (suggestionsOpen || usersOpen) && "bg-ink/[0.08]")}
            >
              <ShieldCheck size={18} aria-hidden="true" />
              {canModerate && queued > 0 && (
                <span className={cx(queueMark, "top-1 right-1")} data-queue-dot="" />
              )}
            </span>
          }
          queued={queued}
          // Shown already, a press leaves it; under something else, it
          // comes to the front.
          onSuggestions={() => (topLayer === "suggestions" ? closeSection() : openSection("suggestions"))}
          onUsers={() => (topLayer === "users" ? closeSection() : openSection("users"))}
          onMemberView={switchMemberView}
        />
      )}
      {user && (
        <>
          {/* Shown, it's held washed with its icon filled, and a second
              press leaves it. */}
          <button
            type="button"
            className={pillLabelled}
            aria-label="Lagret"
            aria-pressed={savedOnly}
            data-tooltip="Lagret"
            data-press=""
            onClick={() => (topLayer === "saved" ? closeSection() : showSaved())}
          >
            <span className={cx(cellWash, savedOnly && "bg-ink/[0.08]")}>
              <Bookmark
                size={18}
                fill={savedOnly ? "currentColor" : "none"}
                aria-hidden="true"
              />
            </span>
          </button>
          <AlertsPopover
            triggerClassName={pillLabelled}
            triggerLabel={alertsName}
            trigger={
              <span className={cellWash}>
                <span className="relative flex">
                  <Bell size={18} aria-hidden="true" />
                  {/* New ones mark the bell, as a set filter marks its
                      button; the inbox's head counts them. */}
                  {alerts > 0 && (
                    <span
                      aria-hidden="true"
                      className="absolute -top-1 -right-1 box-content size-2 rounded-full border-[1.5px] border-surface bg-accent"
                      data-alerts-badge=""
                    />
                  )}
                </span>
              </span>
            }
            onOpen={(id, target) => openPost(id, target)}
            // Read when the pointer moves, by when it is defined below.
      onHover={(id, hovering) => hoverCard(id, hovering)}
          />
        </>
      )}
      {/* Lesemodus: the list and its entries across the window, without
          the map; in it, its top bar has the way back. */}
      {!reading && (
      <button
        type="button"
        className={pillButton}
        aria-label="Lesemodus"
        data-tooltip="Lesemodus"
        data-reading-toggle=""
        data-press=""
        onClick={toggleReading}
      >
        <span className={cellWash}>
          <BookOpen size={18} aria-hidden="true" />
        </span>
      </button>
      )}
      <SettingsMenu
        triggerClassName={pillButton}
        trigger={settingsMark}
        // The list's view, here rather than over the list.
        // Lesemodus has one of its own.
        views={reading ? undefined : listViews}
        onSettings={user ? () => openProfile("settings") : undefined}
      />
    </div>
  );
  /** What closes each panel: its close button, Escape, or a swipe down. */
  function closeLayer(layer: Layer) {
    if (layer === "project") return editsClose.current ? editsClose.current() : closePost();
    if (layer === "entry") return closeEntry();
    if (layer === "profile") return closeProfile();
    if (layer === "transit") return stretchEdits.current ? stretchEdits.current() : closePick();
    if (layer === "street") return streets.close();
    if (layer === "editor")
      return editorClose.current ? editorClose.current() : closeEditor();
    closeSection();
  }
  const layerTitles: Record<Layer, string> = {
    project: post?.title || "Prosjektet finnes ikke",
    entry: entry?.title || "Fant ikke oppslaget",
    profile: `Profilen til ${panelProfileName ?? ""}`,
    account: accountStart.view === "settings" ? "Innstillinger" : "Din profil",
    saved: "Lagret",
    alerts: "Varsler",
    transit:
      pageOfPick?.title ??
      (panelPick?.kind === "section"
        ? `Strekningen ${panelPick.ends.map((end) => end.name).join(" – ")}`
        : panelPick?.kind === "line"
          ? `Linje ${transit.lines?.get(panelPick.id)?.code ?? ""}`
          : panelPick?.kind === "vehicle"
            ? panelPick.name
            : `Avganger fra ${panelPick?.name ?? ""}`),
    street: panelStreet?.name ?? "Gata",
    suggestions: "Forslag",
    users: "Brukere",
    editor: canModerate ? "Nytt prosjekt" : "Foreslå prosjekt",
  };
  /** What a panel holds when what it was opened on isn't there: under a header, as any other's. */
  const missingPage = (title: string, back: string, onBack: () => void) => (
    <>
      <PanelHeader title={title} />
      <div className="flex min-h-[250px] flex-col items-center justify-center gap-[18px] px-6 py-[55px] text-center text-muted">
        <MapPin size={24} />
        <button className={primaryCta} onClick={onBack}>
          {back}
        </button>
      </div>
    </>
  );
  /**
   * A panel's content, written once: a sidebar layer in its current mode on
   * desktop, a drawer on phones.
   */
  function layerContent(layer: Layer) {
    if (layer === "project" && post) return projectPage(post);
    if (layer === "transit" && stretchPost) return stretchPost;
    const frame = {
      mobile: isMobile,
      name: layer,
      active: topLayer === layer && !searchOver,
      onClose: () => closeLayer(layer),
    };
    switch (layer) {
      case "project":
        return (
          <Panel {...frame} closeLabel="Lukk prosjekt">
            {missingPage("Prosjektet finnes ikke", "Tilbake til prosjektene", () => closePost())}
          </Panel>
        );
      case "entry":
        return (
          <Panel {...frame}>
            {entry ? (
              <EntryPanel
                key={entry.path}
                entry={entry}
                all={projects}
                arrival={entryArrival}
                onSearch={!isMobile && !reading ? openSearchOver : undefined}
              />
            ) : toCome ? (
              <LoadingState className="flex-1 py-10">Henter prosjektene …</LoadingState>
            ) : (
              missingPage("Fant ikke oppslaget", "Tilbake", () => closeEntry())
            )}
          </Panel>
        );
      case "profile":
        return (
          <Panel {...frame} closeLabel="Lukk profil">
            <ProfileOverlay
              key={panelProfileName}
              username={panelProfileName!}
              onOpenComment={openFromProfile}
            />
          </Panel>
        );
      case "account":
        return (
          <Panel {...frame}>
            <AccountPanel
              key={accountStart.n}
              initialView={accountStart.view}
              onSignedOut={() => signedOut()}
            />
          </Panel>
        );
      case "saved":
        return (
          <Panel {...frame}>
            <SavedProjects
              projects={savedProjects}
              activity={activity}
              density={density}
              news={news}
              // As the list's, where it's lowered as the list is.
              onOpen={layerPoint("saved") === 1 ? openCard : openListCard}
              onSave={saveCard}
              // Read when the pointer moves, by when it is defined below.
      onHover={(id, hovering) => hoverCard(id, hovering)}
            />
          </Panel>
        );
      case "alerts":
        return (
          <Panel {...frame}>
            <AlertList
              onOpen={(id, target) => openPost(id, target)}
              // Read when the pointer moves, by when it is defined below.
      onHover={(id, hovering) => hoverCard(id, hovering)}
            />
          </Panel>
        );
      case "users":
        return (
          <Panel {...frame}>
            <UserList onOpenProfile={showProfile} />
          </Panel>
        );
      case "transit":
        return (
          panelPick && (
            <Panel
              {...frame}
              closeLabel={panelPick.kind === "section" ? "Lukk strekning" : panelPick.kind === "line" ? "Lukk linje" : panelPick.kind === "vehicle" ? "Lukk" : "Lukk avganger"}
            >
              <TransitPanel
                pick={panelPick}
                lines={transit.lines}
                routes={transit.routes}
                tab={transit.tab}
                onTab={transit.setTab}
                projects={projects}
                tracks={tracks}
                onProject={openFromPanel}
                onPointProject={transit.setPointed}
                onHighlight={transit.setHighlight}
                onOpen={transit.open}
                onBack={transit.back}
              />
            </Panel>
          )
        );
      case "street":
        return (
          panelStreet && (
            <Panel {...frame} closeLabel="Lukk gata">
              <StreetPanel
                key={panelStreet.id}
                pick={panelStreet}
                plans={streets.plans}
                onProject={(id) => openPost(id, {}, true)}
              />
            </Panel>
          )
        );
      case "editor":
        return (
          <Panel {...frame}>
            {canModerate ? (
              <ProjectEditor
                key={editorSeed.key}
                initial={editorSeed.draft}
                view={editorSeed.view}
                closeRef={editorClose}
                dirtyRef={editorDirty}
                onClose={closeEditor}
                onSave={async (project) => {
                  // With the programme it's in, or a programme's sections.
                  await mutate({
                    action: "project",
                    project,
                    create: true,
                    membership: true,
                  });
                  clearSearch();
                  setStatus(defaultStatus);
                  setCategory([]);
                  setSavedOnly(false);
                  setEditorOpen(false);
                  notify("Prosjektet er lagt til");
                  if (editorSeed.suggestionId)
                    resolveResearch(editorSeed.suggestionId, project.id);
                  openPost(project.id);
                  // Not in this render's project list yet, so frame it directly.
                  if (!isMobile) fitProjects([project]);
                }}
              />
            ) : (
              <ProjectEditor
                suggest
                key={editorSeed.key}
                initial={editorSeed.draft}
                view={editorSeed.view}
                closeRef={editorClose}
                dirtyRef={editorDirty}
                onClose={closeEditor}
                onSave={async (project) => {
                  await suggest({ kind: "project", project });
                  closeEditor();
                  notify("Forslaget er sendt");
                }}
              />
            )}
          </Panel>
        );
      case "suggestions":
        return (
          <Panel {...frame}>
            <SuggestionList
              onOpenProject={(id) => openPost(id)}
              onEditProject={(id) => openPost(id, { edit: true })}
              onOpenResearch={openResearch}
              onChange={() => void refresh().catch(() => {})}
            />
          </Panel>
        );
    }
  }
  const drawerBody = (
    <>
      <CoveredLayer
        className="flex min-h-0 flex-1 flex-col"
        // Under the panels it stays in place, ready to swipe back to.
        // So it does under the search's sheet.
        covered={liveLayers.length > 0 || (isMobile && searchOpen)}
        aria-hidden={liveLayers.length > 0 || (isMobile && searchOpen) || undefined}
      >
        <FoldAway>{projectResults(listHead)}</FoldAway>
      </CoveredLayer>
    </>
  );
  // Phones: the panel drawers, bottom to top. Ones replaced by another
  // stay open under it until it is up.
  const mobileLayers = [
    ...held.filter((layer) => !layers.includes(layer)),
    ...layers,
  ];
  /** Heights a panel's drawer rests at; without them, the full one. */
  function layerSnap(layer: Layer) {
    // Lesemodus: every panel at full height, as a page.
    if (reading) return undefined;
    // A project keeps its height as it slides away.
    const point = layer === "project" ? pointOf(panelPostId) : layerPoint(layer);
    const vehicle = layer === "transit" && panelPick?.kind === "vehicle";
    const written =
      layer === "editor" ||
      (layer === "account" && accountStart.view === "settings") ||
      (layer === "project" && editingPost) ||
      (layer === "transit" && editingStretch);
    return {
      points: vehicle ? vehicleSnapPoints : written ? writtenSnapPoints : panelSnapPoints,
      point,
      onChange: (next: DrawerSnapPoint) => movePanel(layer, next),
      folded: isFolded(point),
      whole: vehicle,
    };
  }
  /** Lesemodus: the page under a layer's, or the one on its way out over it (`useTrail`). */
  function trailDrawer(layer: "project" | "entry", id: string, leaving: boolean, index: number) {
    const trail = layer === "project" ? postTrail : entryTrail;
    const project = layer === "project" ? projects.find((item) => item.id === id) : undefined;
    const found = layer === "entry" ? trailEntries.find((item) => item.path === id) : undefined;
    if (!project && !found) return null;
    return (
      <PanelDrawer
        key={`${layer}-${id}`}
        name={layer}
        title={project?.title ?? (found ? entryHeadline(found) : "")}
        photoLed={!!project && projectPhotos(project).length > 0}
        index={index}
        // All closed at once, the one under goes with the one over it.
        open={!leaving && (liveLayers.includes(layer) || held.includes(layer))}
        active={false}
        onDismiss={() => {}}
        onClosed={() => {
          if (!leaving) return;
          trail.left();
          // Gone back from to the page opened from it, it lies under that
          // one now, as it was left then.
          const from = layer === "project" ? postFrom : entryFrom;
          if (from?.id === id) requestAnimationFrame(() => scrollPage(id, from.scroll));
        }}
      >
        {project
          ? projectPage(project, false)
          : found && (
              <Panel mobile name="entry" active={false} onClose={() => {}}>
                <EntryPanel key={id} entry={found} all={projects} startScroll={trail.under?.scroll} />
              </Panel>
            )}
      </PanelDrawer>
    );
  }
  const layerDrawer = (layer: Layer, index: number) => (
    <PanelDrawer
      key={
        layer === "project"
          ? `project-${panelPostId}`
          : layer === "entry"
            ? `entry-${panelEntryPath}`
            : layer
      }
      name={layer}
      title={layerTitles[layer]}
      photoLed={
        (layer === "project" && !!post && projectPhotos(post).length > 0) ||
        (layer === "transit" && !!pageOfPick && projectPhotos(pageOfPick).length > 0)
      }
      index={index}
      open={liveLayers.includes(layer) || held.includes(layer)}
      active={layer === topLayer}
      onDismiss={() => {
        if (liveLayers.includes(layer)) closeLayer(layer);
      }}
      onOpened={() => {
        if (layer === topLayer && held.length) setHeld([]);
        // Let go lower while it still came up, opened over a higher one, or
        // back as the window is a phone's again: what stands over it is put
        // away only now.
        const drawer = layer === topLayer && panelOverMap && !reading ? drawerOf(layer) : undefined;
        if (drawer && drawerPart.loaded?.showsUnder(drawer)) putAwayUnder(layer, drawer);
      }}
      onClosed={() => exited(layer)}
      onEnter={
        layer === "project"
          ? () => {
              if (!meetPost.current) return;
              meetPost.current = false;
              // A frame on, the two start moving together.
              requestAnimationFrame(() => {
                if (!meetPending.current) return;
                meetPending.current = false;
                setMeetQuickly(true);
                setSnapPoint(middleSnapPoint);
              });
              meetPending.current = true;
            }
          : undefined
      }
      // Resting over the map, it carries the map controls.
      edge={
        <div
          ref={panelSlot(layer).node}
          data-map-controls-slot={layer}
          className={controlsSlotClasses}
        />
      }
      onMotion={(motion) => {
        coverControls(panelSlot(layer).slot.current, motion);
        // Dragged, the map under it is seen to first.
        if (motion.swiping) uncoverMap(layer);
      }}
      snap={layerSnap(layer)}
    >
      {layerContent(layer)}
    </PanelDrawer>
  );
  const panelDrawers =
    isMobile &&
    mobileLayers
      .flatMap((layer) => {
        const live = { layer, id: "", leaving: false };
        if (layer !== "project" && layer !== "entry") return [live];
        const { under, leaving } = layer === "project" ? postTrail : entryTrail;
        return [
          ...(under ? [{ layer, id: under.id, leaving: false }] : []),
          live,
          ...(leaving ? [{ layer, id: leaving, leaving: true }] : []),
        ];
      })
      // Bottom to top, each over the one before it.
      .map(({ layer, id, leaving }, index) =>
        id && (layer === "project" || layer === "entry")
          ? trailDrawer(layer, id, leaving, index)
          : layerDrawer(layer, index),
      );

  // Lesemodus (desktop): one plain bar across the top, lined up with the
  // column under it: the mark and name, the search, then the way back to
  // the map, one's own places and settings, and the account.
  const readingNav = readingDesktop && (
    <header
      className="pointer-events-auto flex h-13 shrink-0 items-stretch gap-3 border-b border-border bg-surface"
      data-reading-nav=""
    >
      <div className="flex shrink-0 items-center">{brand}</div>
      <div className="flex min-w-0 max-w-sm flex-1 items-stretch" role="search">
        {desktopSearch}
      </div>
      {/* Signed in, the name on the column's edge, its wash past it, as
          the list's place and sort under it; signed out, the pill. */}
      <nav
        className={cx("ml-auto flex shrink-0 items-stretch", user?.username && "-mr-3")}
        aria-label="Konto"
        data-explorer-nav=""
      >
        {readingExit}
        {pillActions}
        {profileButton}
      </nav>
    </header>
  );
  // The sidebar, a panel or the corner card lies over the map's top-left
  // corner: 18px under the card (8px in, 54px tall).
  const legendLeft = isMobile || (sidebarMode === "collapsed" && liveLayers.length === 0) ? undefined : sidebarCoverCss();
  const legendOffset = useMemo(() => (isMobile ? undefined : legendLeft ? { left: legendLeft } : { top: 62 }), [isMobile, legendLeft]);
  return (
    <ReadingContext value={readingMode}>
    <DrawSurfaceProvider off={isMobile}>
      <div
        className={cx(
          "relative flex h-dvh min-h-0 overflow-hidden bg-canvas motion-reduce:[&_*]:transition-none motion-reduce:[&_*]:animate-none",
          isMobile ? "flex-col" : "flex-row",
          // While the panel is resized: one cursor, no selection, map at rest.
          "data-resizing:cursor-col-resize data-resizing:select-none [&[data-resizing]_[data-project-map]]:pointer-events-none",
        )}
        ref={rootRef}
        // Desktop: the page doesn't scroll under it (see globals.css).
        data-explorer-root=""
        // Lesemodus: content in a column down the window (see globals.css).
        data-reading={reading ? "" : undefined}
      >
        {!isMobile && (
          // The sidebar floats over the map, which runs on under it: a
          // floating sheet, as far in from the window's top, side and bottom
          // as from the account's card below it. What lies between lets the map be.
          <aside
            ref={panelRef}
            id="project-panel"
            className={cx(
              "pointer-events-none absolute z-10 flex flex-col",
              // Lesemodus: the whole window, a plain page, the map put
              // away under it.
              reading ? "inset-0 bg-surface" : "inset-y-2 left-2 w-(--sidebar-width)",
            )}
            // The width (`--panel-width`, see `PanelResizer`) is set here,
            // not on the page: a change there would restyle the map's every
            // shape each frame of a resize.
            style={
              {
                "--sidebar-width": `var(--panel-width,${defaultSidebarWidth})`,
              } as CSSProperties
            }
            aria-label="Prosjekter"
            data-sidebar-mode={sidebarMode}
            // Lesemodus: over its bar and headers too. (A menu's own is
            // elsewhere on the page.)
            onWheel={
              reading
                ? (event) => {
                    if (event.currentTarget.contains(event.target as Node)) scrollPageByWheel(event.nativeEvent);
                  }
                : undefined
            }
          >
            {sidebarMode === "collapsed" && (
              // Collapsed, the toggle and the logo stand on a card in the
              // corner, bordered and shadowed as the map's controls are, each
              // exactly where the sheet's header had them.
              <div
                className={cx(
                  mapTile,
                  // As tall as the sheet's header and its border, so the toggle's
                  // wash stands where it stood.
                  "pointer-events-auto absolute top-0 left-0 flex h-[54px] items-stretch pr-4",
                  // Its logo 6px in from the toggle (4px in, 44px wide).
                  osmFocus ? "pl-2.5" : "pl-[54px]",
                )}
                inert={liveLayers.length > 0}
                aria-hidden={liveLayers.length > 0 || undefined}
                data-sidebar-tab=""
              >
                <div className="flex" data-explorer-brand="">
                  {brand}
                </div>
              </div>
            )}
            {!osmFocus && !reading && (
              // Inside the sheet's border and the bar's padding. Panels
              // (z 40 up) cover it.
              <div className="pointer-events-auto absolute top-px left-[5px] z-30 h-13">
                {sidebarToggle}
              </div>
            )}
            {readingNav}
            <div className="relative min-h-0 flex-1" data-sidebar-sheet="">
              {/* The base layer: stays mounted under panels, so it keeps its scroll. */}
              <CoveredLayer
                className={cx(
                  "pointer-events-auto absolute inset-0 flex flex-col",
                  // The bar's height (h-13), as `useFloatingHeader` would
                  // measure it: set from the server's HTML, so hydrating
                  // doesn't restyle every row under it to set it. Lesemodus
                  // hides the bar.
                  !reading && "[--header-height:52px]",
                  reading ? "bg-surface" : sidebarSheet,
                  explorerHidden ? "invisible" : !reading && sheetShadow,
                )}
                data-explorer-layer=""
                // Live again as soon as a panel starts sliding away, so focus
                // can return to the card it was opened from.
                covered={sidebarMode === "collapsed" || liveLayers.length > 0}
                aria-hidden={liveLayers.length > 0 || undefined}
              >
                {sidebarBar}
                {projectResults()}
                {/* What the search finds, in the list's place under the bar. */}
                {resultsShown && !reading && !searchOver && (
                  <div
                    className="absolute inset-x-0 top-(--header-height) bottom-0 z-10 overflow-y-auto overscroll-contain bg-surface px-gutter-scroll scroller"
                    data-search-ui=""
                  >
                    {searchResults}
                  </div>
                )}
              </CoveredLayer>
              {searchOver && (
                // Beside the map: the search opened over an entry, its
                // field and what it finds on a sheet over the panels; a
                // pick opens in the entry's place, Escape goes back to it.
                <div
                  className={cx("pointer-events-auto absolute inset-0 z-[80] flex flex-col", sidebarSheet, sheetShadow)}
                  data-search-over=""
                >
                  <div className="flex h-13 shrink-0 items-stretch px-1">
                    {/* Back to the entry it was opened over; its ✕ in the
                        field empties it, as the sidebar's does. */}
                    <button
                      type="button"
                      className={cx(tileCell, "h-full w-11")}
                      onClick={() => cancelSearch()}
                      aria-label="Tilbake"
                      data-tooltip="Tilbake"
                      data-search-back=""
                    >
                      <span className={cellWash}>
                        <ArrowLeft size={18} aria-hidden="true" />
                      </span>
                    </button>
                    {desktopSearch}
                  </div>
                  <div
                    className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-gutter-scroll scroller"
                    data-search-ui=""
                  >
                    {resultsShown && searchResults}
                  </div>
                </div>
              )}
              {readingDesktop && resultsShown && (
                // Lesemodus: what the top bar's search finds, over the
                // page, whatever is open.
                <div
                  className="pointer-events-auto absolute inset-0 z-[80] overflow-y-auto overscroll-contain bg-surface scroller"
                  data-search-ui=""
                  data-reading-results=""
                >
                  {searchResults}
                </div>
              )}
              {layers.map((layer, index) => (
                // Panels cover the list, sheets of their own laid on it, and
                // slide in from the left.
                <div
                  key={
                    layer === "project"
                      ? `project-${panelPostId}`
                      : layer === "entry"
                        ? `entry-${panelEntryPath}`
                        : layer
                  }
                  className={cx(
                    reading ? "bg-surface" : sidebarSheet,
                    // Over a collapsed sidebar, the first panel casts it.
                    explorerHidden && index === 0 && sheetShadow,
                    "pointer-events-auto absolute inset-0 flex animate-panel-in flex-col",
                  )}
                  style={{ zIndex: 40 + index }}
                  data-sidebar-layer={layer}
                  data-project-layer={layer === "project" ? "" : undefined}
                  data-exiting={exiting.includes(layer) || undefined}
                  // Not as it leaves: that restyles all it holds, as much
                  // as the list coming back under it, in the frame it sets off.
                  inert={layer !== topLayer && !exiting.includes(layer)}
                >
                  {layerContent(layer)}
                </div>
              ))}
            </div>
            {!explorerHidden && !reading && (
              // The account, on a card of its own under the sheet: the
              // avatar and name (or logging in) at its start, its buttons at
              // its end. Panels leave it be.
              <div
                className={cx(
                  mapTile,
                  "pointer-events-auto relative mt-2 flex h-13 shrink-0 items-stretch justify-between gap-2 px-2",
                )}
                data-explorer-pill=""
              >
                <nav
                  className="flex items-stretch"
                  aria-label="Konto"
                  data-explorer-nav=""
                >
                  {profileButton}
                </nav>
                {pillActions}
              </div>
            )}
            {/* The column's right edge, the sheet and its foot alike. */}
            {!reading &&
              (sidebarMode === "normal" || liveLayers.length > 0) && (
                <PanelResizer
                  className="pointer-events-auto"
                  panel={panelRef}
                  root={rootRef}
                  controls="project-panel"
                  onResizeStart={() => mapApi.current?.beginResize()}
                  // The list takes what the sidebar now leaves in sight.
                  onResizeEnd={() => {
                    mapApi.current?.endResize();
                    setPanelResized((n) => n + 1);
                  }}
                />
              )}
          </aside>
        )}

        <main
          className={cx(
            "relative isolate flex min-h-0 min-w-0 flex-1 overflow-hidden bg-surface",
            // Lesemodus on desktop: put away, as it was, to come back to
            // at once (the sidebar lies across it).
            reading && !isMobile && "invisible",
          )}
          aria-label="Utforsk prosjekter"
          inert={(reading && !isMobile) || undefined}
        >
          <section
            className="relative isolate h-full min-h-0 w-full min-w-0 flex-1"
            aria-label="Prosjektkart"
            // Desktop: where the map starts in sight, past the sidebar or a
            // panel, for the scale and the pointer's position at its
            // bottom left; collapsed with none open, the map's own edge.
            style={
              isMobile
                ? undefined
                : ({
                    "--map-start":
                      sidebarMode === "collapsed" && liveLayers.length === 0
                        ? "0px"
                        : sidebarCoverCss(),
                  } as CSSProperties)
            }
          >
            {/* Desktop: a project being drawn takes the map beside the
                sidebar. */}
            {/* Where the editor draws a project (see `useDrawSurface`). */}
            <DrawSurface
              className="absolute inset-y-0 right-0 z-[700] empty:hidden"
              style={
                {
                  left: isMobile ? 0 : `calc(${sidebarCoverCss()} + ${sidebarInset}px)`,
                  // The drawing map starts in sight at its own edge.
                  "--map-start": "0px",
                } as CSSProperties
              }
              data-draw-surface=""
            />
            {mapWanted && (
              // Lesemodus: hidden where it lies, so it keeps its size and
              // view.
              <div className={cx("contents", reading && "invisible")} inert={reading || (isMobile && searchOpen) || undefined}>
            {toCome ? <MapLoading /> : (
            <MapInSlot
              projects={
                osm.on && osm.hideProjects ? noProjects : mapShownProjects
              }
              initialView={initial.view}
              onViewChange={onMapView}
              onReady={onMapReady}
              onGestureStart={onMapGesture}
              onUserMove={onMapMove}
              bottomInset={isMobile ? mobileMapInset : undefined}
              // The sidebar lies over the map's left edge, collapsed too, so
              // what it frames stays put as it comes back.
              leftInset={isMobile ? undefined : sidebarCover}
              foldCredits={isMobile && nothingMatches}
              slot={
                isMobile
                  ? panelOverMap && topLayer
                    ? panelSlot(topLayer).slot
                    : controlsSlot
                  : undefined
              }
              selectedId={selectedId}
              selectedGroup={openSections}
              onSelect={(id) => (id ? openPost(id, {}, true) : onMapTap())}
              osm={osm.layer}
              transit={transitLayer}
              streets={streetLayer}
              onContextMenu={isMobile ? undefined : openMapMenu}
              legend={legendShown}
              legendUncertain={timeTravel.on}
              legendOffset={legendOffset}
              overlays={mapOverlays}
              modes={mapModes}
              locate={locateControl}
              // None anywhere (or the projects off): nothing to change.
              view={streetLayer.plans.length || streetLayer.open ? streetSwitch : undefined}
            />
            )}
              </div>
            )}
            {(mapMenu || mapMenuPart.loaded) && (
            <MapContextMenu
              at={mapMenu}
              canModerate={canModerate}
              onClose={() => setMapMenu(null)}
              onCreate={() => {
                if (!mapMenu) return;
                const { point, zoom } = mapMenu;
                const [place] = placesAt(point);
                openEditor(place ? { city: place } : undefined, {
                  center: point,
                  // Close enough to draw at, or as close as it already was.
                  zoom: Math.min(Math.max(Math.round(zoom), 16), 18),
                });
              }}
            />
            )}
            {!isMobile && timeTravel.open && !osm.on && (
              // Along the map's foot, in the middle of what's in sight: the
              // time rail. Where that's narrow, only clear of the controls.
              <div className="@container pointer-events-none absolute right-0 bottom-4 z-[640]" style={{ left: liveLayers.length > 0 || sidebarMode !== "collapsed" ? sidebarCoverCss() : 0 }} data-time-rail="">
                <div className="flex justify-center px-20 @max-[540px]:pl-3">{timeTravelBar}</div>
              </div>
            )}
            {!isMobile &&
              transit.on && (
                // Over the map's top, clear of the sidebar and of a
                // panel (under the bar for new roads and railways while
                // that's on): the network's bar, while it's brought forward.
                <div
                  className={cx(
                    "pointer-events-none absolute z-[660] flex -translate-x-1/2 flex-col items-center gap-2 *:pointer-events-auto",
                    // In line with the corner card.
                    osm.on ? "bottom-8" : "top-2",
                  )}
                  style={
                    liveLayers.length > 0 || sidebarMode !== "collapsed"
                      ? {
                          left: `calc(50% + ${sidebarCoverCss()} / 2)`,
                          width: `min(520px, calc(100% - ${sidebarCoverCss()} - 48px))`,
                        }
                      : { left: "50%", width: "min(520px, calc(100% - 400px))" }
                  }
                >
                  {transitBar}
                </div>
              )}
            {isMobile && (transit.on || timeTravel.open) && (
              <div
                className={cx(
                  "pointer-events-none absolute inset-x-2 z-[640] flex flex-col items-center gap-2 *:pointer-events-auto",
                  "transition-[opacity,visibility] duration-150 motion-reduce:transition-none",
                  // A sheet at full height leaves only its upper edge in sight.
                  liveLayers.length > 0 && !panelOverMap && "invisible opacity-0",
                  "top-[calc(8px+env(safe-area-inset-top))]",
                )}
              >
                {transit.on ? transitBar : timeTravelBar}
              </div>
            )}
            {osm.on && (
              <OsmPanel
                review={osm}
                keyboard={liveLayers.length === 0}
                onCreate={openEditor}
                onOpenProject={(id) => openPost(id)}
                className="absolute top-3 left-1/2 z-[660] -translate-x-1/2 max-md:right-17 max-md:left-3 max-md:w-auto max-md:translate-x-0"
              />
            )}
          </section>
        </main>

        {settingsOpen && user && !isMobile && (
          <SettingsDialog
            user={user}
            onClose={() => setSettingsOpen(false)}
            onSignedOut={() => signedOut()}
          />
        )}
        {signOutOpen && (
          <SignOutPrompt
            mobile={isMobile}
            onClose={() => setSignOutOpen(false)}
            onSignedOut={signedOut}
          />
        )}
      </div>
      {/* Phones: the list's drawer and the panels', beside the root (see
          `SheetLayer`). */}
      {isMobile && (
        <SheetLayer reading={reading}>
          <Drawer
            open
            // Lesemodus: a page at full height, which scrolls and stays
            // where it is, the map put away.
            fixed={reading}
            snapPoints={reading ? undefined : drawerSnapPoints}
            snapPoint={reading ? undefined : snapPoint}
            onSnapPointChange={(point, details) => {
              // Swiped past its lowest point, it stays open:
              // The navigation drawer always settles at its compact height.
              if (point === null) {
                details.cancel();
                minimizeDrawer();
                return;
              }
              if (point === compactSnapPoint) {
                minimizeDrawer();
                return;
              }
              setSnapPoint(point);
            }}
            onOpenChange={(open, details) => {
              if (open) return;
              details.cancel();
              // Escape belongs to the panel or dialog on top, if any.
              if (
                details.reason === "escape-key" &&
                // Or to the search's sheet (`escapeSearch`).
                (searchOpen || liveLayers.length || document.querySelector("dialog[open]"))
              )
                return;
              if (!reading) minimizeDrawer();
            }}
          >
            <DrawerVirtualKeyboardProvider>
              <DrawerContent
                restOffset
                floating={reading ? undefined : snapPoint !== 1}
                onMotion={followDrawer}
                edge={
                  <>
                    <div
                      ref={controlsSlotNode}
                      data-map-controls-slot=""
                      className={cx(
                        controlsSlotClasses,
                        "peer",
                        // A panel covers the map, all but a sliver.
                        "group-data-map-covered/drawer-popup:invisible group-data-map-covered/drawer-popup:opacity-0",
                      )}
                    />
                    {/* Nothing matches: a note riding the drawer's top edge,
                    level with the controls and gone with them, the credits
                    folded for it. Pressed, it clears the filters. */}
                    {nothingMatches && (
                      <div
                        className={cx(
                          controlsSlotClasses,
                          "pointer-events-none peer-data-covered:invisible peer-data-covered:opacity-0",
                          "group-data-map-covered/drawer-popup:invisible group-data-map-covered/drawer-popup:opacity-0",
                        )}
                      >
                        <button
                          type="button"
                          data-base-ui-swipe-ignore=""
                          aria-label="Ingen treff med filtrene, nullstill filtre"
                          className="pointer-events-auto absolute bottom-[19px] left-1/2 flex h-9 max-w-[calc(100%-7rem)] -translate-x-1/2 animate-panel-fade-in items-center gap-2 rounded-full border border-border bg-surface px-3.5 text-ui font-medium whitespace-nowrap text-ink shadow-popover hover:bg-surface-muted active:bg-surface-muted"
                          onClick={resetFilters}
                        >
                          <SearchX
                            size={16}
                            className="shrink-0 text-muted"
                            aria-hidden="true"
                          />
                          <span className="truncate">
                            Ingen treff med filtrene
                          </span>
                          <X
                            size={14}
                            className="-mr-1 shrink-0 text-muted"
                            aria-hidden="true"
                          />
                        </button>
                      </div>
                    )}
                  </>
                }
                screenEdge={
                  // Still on the screen as the sheet moves under them: the
                  // dock, on the blur of the list's own rows. They stay
                  // while a panel is over them, so they are already there
                  // as a closing panel leaves.
                  !reading && (
                    <>
                      <DockBlur />
                      {dock}
                    </>
                  )
                }
                data-explorer-drawer=""
                data-panel-open={liveLayers.length > 0 || undefined}
                data-map-covered={liveLayers.length > 0 || undefined}
                motion={meetQuickly ? "quick" : undefined}
                className={cx(
                  mobileDrawerClasses,
                  // Never pulled down, the page needs no line at its top.
                  reading ? cx(readingDrawer, "border-t-0!") : listDrawer,
                  // Let a swipe move the drawer before its content starts scrolling,
                  // unless the content is scrolled already (`useScrolledMark`).
                  !reading &&
                    snapPoint !== 1 &&
                    "[&_[data-drawer-scroll]:not([data-scrolled])]:overflow-y-hidden",
                )}
                contentClassName={cx(mobileDrawerInnerClasses, !reading && mobileDrawerOpensAt, unselectable)}
                // Folded, a tap over the dock unfolds it a step, as on the grip.
                onClick={(event) => {
                  if (reading || !isFolded(snapPoint)) return;
                  if ((event.target as Element).closest("button, a, input, dialog")) return;
                  setSnapPoint(middleSnapPoint);
                }}
                onWheel={(event) => {
                  if (
                    reading ||
                    snapPoint === 1 ||
                    event.ctrlKey ||
                    event.deltaY <= 4 ||
                    Math.abs(event.deltaX) > Math.abs(event.deltaY) ||
                    (event.target instanceof Element &&
                      event.target.closest("[popover], dialog"))
                  ) {
                    return;
                  }

                  // A step: folded, to the middle, the map still in sight.
                  setSnapPoint(isFolded(snapPoint) ? middleSnapPoint : 1);
                }}
                handle={
                  !reading && <div className={gripStrip}>
                    <button
                      ref={drawerHandleRef}
                      className={cx(
                        gripTarget,
                        "group/handle p-0",
                        "transition-opacity duration-150 hover:text-accent motion-reduce:transition-none",
                        "group-data-panel-open/drawer-popup:opacity-0",
                        // At full height it can only come down: the grip
                        // goes, its press (and the head's drag) stays.
                        snapPoint === 1 && "[&>*]:opacity-0",
                      )}
                      aria-label={
                        snapPoint === 1
                          ? "Vis mer av kartet"
                          : "Utvid prosjektlisten"
                      }
                      // A step at a time: folded to the middle, the map
                      // still in sight; from there to the full height.
                      onClick={() =>
                        snapPoint === 1
                          ? minimizeDrawer()
                          : setSnapPoint(isFolded(snapPoint) ? middleSnapPoint : 1)
                      }
                    >
                      <DrawerGrip />
                    </button>
                  </div>
                }
              >
                <DrawerTitle>Utforsk prosjekter</DrawerTitle>
                <DrawerDescription className="sr-only">
                  {reading
                    ? "Prosjektene, med steder, kategorier, utviklere og planer."
                    : "Dra eller trykk på håndtaket for å endre høyden. Utforsk kart, prosjekter og dem du har lagret."}
                </DrawerDescription>
                {drawerBody}
              </DrawerContent>
            </DrawerVirtualKeyboardProvider>
          </Drawer>
          <SearchDrawer open={searchOpen} field={sheetSearch} onClose={cancelSearch}>
            {searchResults}
          </SearchDrawer>
          {panelDrawers}
          {/* Lesemodus: over whatever is open. */}
          {reading && dock}
        </SheetLayer>
      )}
    </DrawSurfaceProvider>
    </ReadingContext>
  );
});
