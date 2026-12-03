"use client";

import {
  type ComponentProps,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  Fragment,
  type ReactNode,
  type RefObject,
  lazy,
  memo,
  startTransition,
  Suspense,
  useCallback,
  useEffect,
  useEffectEvent,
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
  AddIcon,
  ArrowsVerticalIcon,
  AsleepIcon,
  BookmarkFilledIcon,
  BookmarkIcon,
  BusIcon,
  CloseIcon,
  DirectionCurveIcon,
  EventScheduleIcon,
  HelmetIcon,
  ListIcon,
  LocationIcon,
  MapIcon,
  NotificationIcon,
  SearchIcon,
  SettingsAdjustIcon,
  SettingsIcon,
  ShapesIcon,
  SunIcon,
  TramIcon,
  UserIcon,
} from "./icons";
import {
  type Bounds,
  type ListProject,
  type Project,
  projectHref,
  projectInBounds,
  statuses,
  statusOrder,
} from "../lib/data";
import {
  defaultDensity,
  defaultSort,
  defaultStatus,
  maxPinnedPlaces,
  noPinnedPlaces,
  parseExploreState,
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
  storedPinnedPlaces,
  storePinnedPlaces,
  subscribeCollapsed,
  subscribeDensity,
  subscribeLegend,
  subscribeProjectsHidden,
  subscribePinnedPlaces,
  type ListDensity,
  type MapView,
} from "../lib/explore-state";
import type { MapApi, MapContextMenuAt, MapViewChange } from "./project-map";
import MapContextMenu from "./map-context-menu";
import OffMapGroup from "./off-map-group";
import {
  extentPoints,
  findPlace,
  inPlace as inPlaceNamed,
  mainCities,
  placeExtent,
  placeInView,
  placeParts,
  places,
  projectPlaces,
} from "../lib/places";
import { errorMessage } from "../lib/api-client";
import { profileHref } from "../lib/profiles";
import { useAuth } from "./auth-provider";
import { useCommunity, usePrefetchRecord } from "./community-provider";
import AccountMenu, { SettingsMenu } from "./account-menu";
import AlertsPopover from "./alerts-popover";
import { BrandMark } from "./brand-mark";
import ProfileAvatar from "./profile-avatar";
import ChoiceSelect from "./choice-select";
import FilterSheet, { FilterPopover, type FilterSection } from "./filter-sheet";
import CategoryFilter from "./category-filter";
import { useOsmModeStored, useOsmReview } from "./osm-review";
import { useTransit } from "./use-transit";
import ProjectCard, { type CardTarget } from "./project-card";
import { useListMotion } from "./use-list-motion";
import PanelResizer from "./panel-resizer";
import { useUnread } from "./unread-provider";
import EmptyState, { EmptyAction, LoadingState } from "./empty-state";
import ActionSheet, { type SheetAction } from "./action-sheet";
import { notify } from "./toast";
import {
  Drawer,
  DrawerContent,
  DrawerTitle,
  DrawerDescription,
  DrawerVirtualKeyboardProvider,
  SheetLayer,
  type DrawerMotion,
  type DrawerSnapPoint,
} from "./drawer";
import {
  CoveredLayer,
  DrawerGrip,
  gripStrip,
  gripTarget,
  mobileDrawerClasses,
  Panel,
  PanelDrawer,
  ScrollFade,
  visibleBottomClasses,
} from "./panel";
import { takeLoginIntent } from "../lib/login-intent";
import { categorySummary } from "../lib/project-filters";
import { framePoints, sectionsOf } from "../lib/programmes";
import { highlightProjectEvent, openProjectEvent } from "../lib/project-overlay";
import { useProjectList } from "./use-project-list";
import { usePanelLayers, type Layer } from "./use-panel-layers";
import {
  defaultSidebarWidth,
  panelWidth,
  sidebarInset,
  useSidebarMode,
} from "./use-sidebar-mode";
import { useUrlSync } from "./use-url-sync";
import type { OpenDataFilters } from "../lib/open-data";
import { useTimeTravel } from "./use-time-travel";
import YearSlider from "./year-slider";
import { isOpening } from "../lib/time-travel";
import { replaceUrl, whenNextSettled } from "../lib/explore-history";
import {
  isExplorerPath,
  pathSegments,
  routeParam,
  routeProjectId,
} from "../lib/explore-route";
import { cx } from "../lib/cn";
import { mobileQuery, useMediaQuery } from "../lib/media";
import { openProfileEvent } from "../lib/profile-overlay";
import type { SidebarMode } from "./sidebar-panel";
import { DrawSurfaceContext } from "./draw-surface";
import WelcomeRow from "./welcome-row";
import StatusKey from "./status-key";
import {
  CompactListIcon,
  ExpandedListIcon,
  LocateIcon,
  SidebarIcon,
} from "./drawn-icons";
import { toggleTheme, useTheme } from "./theme-toggle";
import {
  countBadge,
  cellWash,
  mapSheet,
  mobileSheet,
  mapTile,
  tileCell,
  tileCellShape,
  tileButton,
  bareChoice,
  filledButton,
  primaryTone,
  sortChoiceFlush,
  sortChoiceFrame,
  labelWash,
  statusTone,
  unselectable,
} from "../lib/ui";
import { useDocumentTitle } from "./use-document-title";

const densityOptions = [
  { value: "compact", label: "Kompakt", Icon: CompactListIcon },
  { value: "expanded", label: "Utvidet", Icon: ExpandedListIcon },
] as const;

// Phones: the views as rows of the account's drawer (or, signed out, of
// settings'), the one shown marked.
const densityRows = (density: ListDensity): SheetAction[] =>
  densityOptions.map(({ value, label, Icon }) => ({
    id: `view-${value}`,
    label,
    icon: <Icon size={20} aria-hidden="true" />,
    selected: density === value,
    onSelect: () => storeDensity(value),
  }));
const statusOptions = statusOrder.map((value) => ({
  value,
  label: statuses[value].label,
  mark: statusTone[value].mark,
}));
const sortIcon = <ArrowsVerticalIcon size={14} />;

/** Where in a project to open: an update, a comment, or a section. */
type PostTarget = {
  /** Opens in edit mode, as from Ettersyn's "Rediger". */
  edit?: boolean;
  updateId?: string;
  commentId?: string;
  section?: "discussion" | "updates";
};
// A project opened over the map rests at this height, the map above it, and
// so does the list as the page opens (`explorerDrawerClasses` places it
// there for the server's HTML).
const middleSnapPoint = 0.58;
// The compact drawer shows just its head along the bottom edge: its sheet's
// edge (1px) and the head (52px and its rule: the place, the order and the
// filters), so the rule closing a folded sheet (`ScrollFade`) falls on the
// head's own. Sheets meet the screen's bottom: no gap under it.
// The search and the account stand over the map in the bar.
const compactSnapPoint = "54px";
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
// Tidsreise's row sits under the tabs, so the folded list grows by it and
// the year stays in sight to scrub while watching the map. The fold is
// still `compactSnapPoint` to the explorer; only the drawer is told the
// taller height (`timeTravelFold`).
const timeTravelRow = 49;
const timeTravelFold = `${Number.parseInt(compactSnapPoint) + timeTravelRow}px`;
const timeTravelSnapPoints: DrawerSnapPoint[] = [
  timeTravelFold,
  middleSnapPoint,
  1,
];
// How long the full list takes to come down to meet a project; the drawers'
// own 450ms otherwise.
const meetTime = 340;
// A project over the map rests at the middle height or the full one. A touch
// on the map folds it down to its header's tiles (a height in
// pixels, measured; see `foldHeight`), over the folded list. The folded
// height is a stop only while it rests there: a swipe down from the middle
// height closes the project in one go.
const projectSnapPoints: DrawerSnapPoint[] = [middleSnapPoint, 1];
/** Folded, a project's snap point is its height in pixels. */
const isFolded = (point: DrawerSnapPoint) => typeof point === "string";
/** The place menu's first option: the map round where one is. */
const nearMeValue = "\u0000near";
/** How far round one's position "Nær meg" frames, in km. */
const nearMeReach = 10;
type PlaceSelectProps = Omit<
  Extract<ComponentProps<typeof ChoiceSelect>, { multiple?: false }>,
  "pins"
>;

/**
 * "Sted", with the places pinned in this browser at its top, set apart by a
 * line, and on phones a switch at its bottom to pin and order them. It keeps
 * its own stores, so pinning redraws just the menu.
 */
function PlaceSelect({ options, ...props }: PlaceSelectProps) {
  const pinned = useSyncExternalStore(
    subscribePinnedPlaces,
    storedPinnedPlaces,
    () => noPinnedPlaces,
  );
  const ordered = useMemo(() => {
    // "Nær meg" leads, above the pinned places, a line under it.
    const near = options[0]?.value === nearMeValue ? options[0] : null;
    const rows = near ? options.slice(1) : options;
    const byValue = new Map(rows.map((option) => [option.value, option]));
    const first = pinned.flatMap((name) => {
      const option = byValue.get(name);
      return option?.pinnable ? [{ ...option, divider: false }] : [];
    });
    const firstValues = new Set(first.map((option) => option.value));
    // A line above the first left, and any a pinned option took along.
    const rest: typeof options = [];
    let divider = first.length > 0;
    for (const option of rows) {
      if (firstValues.has(option.value)) divider ||= !!option.divider;
      else {
        rest.push({ ...option, divider: divider || option.divider });
        divider = false;
      }
    }
    const listed = [...first, ...rest];
    if (!near) return listed;
    const [next, ...after] = listed;
    return next ? [near, { ...next, divider: true }, ...after] : [near];
  }, [options, pinned]);
  const pins = useMemo(
    () => ({
      values: pinned,
      max: maxPinnedPlaces,
      onChange: storePinnedPlaces,
      editLabel: "Rediger listen",
    }),
    [pinned],
  );
  return <ChoiceSelect {...props} options={ordered} pins={pins} />;
}

/** The open project's drawer, the last one in while another leaves. */
const projectDrawer = () =>
  [
    ...document.querySelectorAll<HTMLElement>(
      "[data-project-drawer]:not([data-ending-style])",
    ),
  ].at(-1);

/**
 * How much of the open project's drawer shows folded: its header's tiles
 * alone, the title and its buttons, out of the map's way. Never lower than
 * the folded list, which it covers.
 */
function foldHeight(): DrawerSnapPoint {
  const drawer = projectDrawer();
  const bar = drawer?.querySelector("[data-project-header]");
  if (!drawer || !bar) return compactSnapPoint;
  const popup = drawer.closest("[data-slot=drawer-popup]") ?? drawer;
  // 8px of its sheet under the tiles, as it has always had: the room a
  // flick down needs to close it.
  const height = Math.round(
    bar.getBoundingClientRect().bottom - popup.getBoundingClientRect().top + 8,
  );
  return `${Math.max(compactMapInset, height)}px`;
}
// The map controls ride a drawer's top edge, 14px clear of its border.
const controlsSlotClasses = cx(
  "absolute inset-x-0 bottom-full h-0",
  "transition-[opacity,visibility] duration-150 motion-reduce:transition-none",
  "data-covered:invisible data-covered:opacity-0",
  "[&_[data-map-controls]]:bottom-[15px]!",
);
/** Hides the map controls in a slot while its drawer would cover them. */
/** A row of the list, and whether it is out of the map's view. */
type ListRow = { project: ListProject; offMap: boolean };
const rowKey = (row: ListRow) => row.project.id;

/**
 * The list's rows, in view and then out of it, moving from one set to the
 * next (see `useListMotion`). The rows it shows are its own state, so each
 * swap redraws the rows alone, not the whole explorer: in a dense area a pan
 * swaps them many times over.
 */
function ListRows({
  items,
  scroller,
  renderCard,
  offMapLabel,
  empty,
}: {
  items: ListRow[];
  scroller: RefObject<HTMLElement | null>;
  /** With the row's place in its list. */
  renderCard: (row: ListRow, index: number) => ReactNode;
  offMapLabel: string;
  /** Shown once the last rows are gone. */
  empty: ReactNode;
}) {
  const rows = useListMotion(items, rowKey, scroller, "data-card-id");
  const inView = rows.filter((row) => !row.offMap);
  const outOfView = rows.filter((row) => row.offMap);
  return (
    <>
      {/* Kept when empty, so rows filtered out can fade in it. */}
      <ol className="relative" data-list-motion="">
        {inView.map(renderCard)}
      </ol>
      {/* A list of their own, so a project coming into view is one row
          moving across rather than every row before it moving down. */}
      {outOfView.length > 0 && (
        <OffMapGroup label={offMapLabel}>
          {outOfView.map(renderCard)}
        </OffMapGroup>
      )}
      {rows.length === 0 && empty}
    </>
  );
}

function coverControls(slot: HTMLElement | null, motion: DrawerMotion) {
  if (!slot) return;
  const covered = motion.visible > viewHeight() * middleSnapPoint + 2;
  if (covered === slot.hasAttribute("data-covered")) return;
  // A snap up hides them at once, where the drawer would have slid over
  // them; a snap down shows them as it arrives. A drag fades them.
  slot.style.transitionDuration = covered && !motion.swiping ? "0ms" : "150ms";
  slot.style.transitionDelay = covered || motion.swiping ? "0ms" : "200ms";
  slot.toggleAttribute("data-covered", covered);
}
/** A drawer's slot for the map controls, which follow its motion. */
function useControlsSlot() {
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const ref = useRef<HTMLDivElement | null>(null);
  const node = useCallback((element: HTMLDivElement | null) => {
    ref.current = element;
    setSlot(element);
  }, []);
  const follow = useCallback(
    (motion: DrawerMotion) => coverControls(ref.current, motion),
    [],
  );
  return { slot, node, follow };
}
const primaryCta = filledButton(primaryTone, "min-h-11 rounded-lg px-4 text-xs");
/** A `textButton` muted and small, at the list's end. */
const quietAction = cx(
  "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-transparent px-2 text-xs font-medium text-muted",
  "hover:text-ink hover:underline hover:underline-offset-4",
  "disabled:pointer-events-none disabled:opacity-45",
);
/**
 * Marks the avatar when a member's suggestions have been reviewed, or, for a
 * moderator, when suggestions wait in the queue in its menu.
 */
const reviewedMark = "absolute size-2.75 rounded-none border-2 border-surface bg-accent";
const reviewedDot = cx(reviewedMark, "-top-0.5 -right-0.5");
/**
 * Counts a member's unseen alerts on their avatar: the one mark it carries
 * then, standing for the reviewed dot too (the menu's rows tell them apart).
 */
const alertsBadge = cx(
  countBadge,
  "absolute -top-1.5 -right-2 box-content border-2 border-surface",
);
/** The avatar's name: "Konto (2 nye varsler, 1 behandlet)". */
function accountLabel(alerts: number, reviewed: number) {
  const marks = [
    alerts > 0 && `${alerts} ${alerts === 1 ? "nytt varsel" : "nye varsler"}`,
    reviewed > 0 && `${reviewed} behandlet`,
  ].filter(Boolean);
  return `Konto${marks.length ? ` (${marks.join(", ")})` : ""}`;
}

const noProjects: ListProject[] = [];

/**
 * Desktop: the top of the sidebar's column, the sheet or a panel in its
 * place: its ring of paper (`shadow-popover`) cut off along its foot,
 * where the account's bar carries it on.
 */
const columnTop = "shadow-popover [clip-path:inset(-3px_-3px_0_-3px)]";
/** The same for a project's header and sheet, standing apart (`data-detached`). */
const detachedRing = cx(
  "[&_[data-project-header]>*]:shadow-popover",
  "[&_[data-project-sheet]]:shadow-popover [&_[data-project-sheet]]:[clip-path:inset(-3px_-3px_0_-3px)]",
);

// Icons in the list's control rows drawn square: square line ends and
// mitred joins, as `drawn-icons.tsx` draws its own.
const drawnIcons =
  "[&_svg]:[stroke-linecap:square] [&_svg]:[stroke-linejoin:miter]";
// Phones: the list head's place and sort, as written and in medium, the
// place in ink: it says where the list is.
const headChoice =
  "[&_[data-slot=choice-trigger]]:font-sans [&_[data-slot=choice-trigger]]:text-sm [&_[data-slot=choice-trigger]]:leading-5 [&_[data-slot=choice-trigger]]:font-medium [&_[data-slot=choice-trigger]]:tracking-normal [&_[data-slot=choice-trigger]]:normal-case";

// Desktop: the place at the end of the search's box, beside the filters:
// in ink and as written, in the search's own type, its wash as tall as the
// filters' (`cellWash`) and as far from the frame.
const placeTileClasses = cx(
  bareChoice,
  // Its own width beside the search, which takes the rest; a very long
  // name gives way at 14 characters.
  "mr-0 min-w-0 shrink-0",
  "[&_[data-slot=choice-trigger]]:h-[34px] [&_[data-slot=choice-trigger]]:min-h-0 [&_[data-slot=choice-trigger]]:px-2.5 [&_[data-slot=choice-trigger]]:font-sans [&_[data-slot=choice-trigger]]:text-ui [&_[data-slot=choice-trigger]]:font-normal [&_[data-slot=choice-trigger]]:tracking-normal [&_[data-slot=choice-trigger]]:normal-case [&_[data-slot=choice-trigger]]:text-ink",
  // Centred, a place's lowercase sits below the chevron's middle: a pixel
  // up puts its x-height level with it.
  "[&_[data-slot=choice-trigger]>span]:-translate-y-px",
  "[&_[data-slot=choice-trigger]>span]:max-w-[14ch] [&_[data-slot=choice-trigger]>span]:truncate",
);

// The sort's name, which folds away to leave its icon.
const sortLabel =
  "[&_[data-slot=choice-trigger]>span]:transition-[max-width,margin,opacity] [&_[data-slot=choice-trigger]>span]:duration-220 [&_[data-slot=choice-trigger]>span]:ease-out-soft";
const sortLabelShown = "[&_[data-slot=choice-trigger]>span]:max-w-24";
const sortLabelFolded =
  "[&_[data-slot=choice-trigger]>span]:max-w-0 [&_[data-slot=choice-trigger]>span]:-ml-1.5 [&_[data-slot=choice-trigger]>span]:opacity-0";
const sortLabelNarrow =
  "narrow:[&_[data-slot=choice-trigger]>span]:max-w-0 narrow:[&_[data-slot=choice-trigger]>span]:-ml-1.5 narrow:[&_[data-slot=choice-trigger]>span]:opacity-0";

// Phones: the place, in the head's type and in ink, a touch target's height.
const inlineChoiceClasses = cx(
  bareChoice,
  "min-w-0 shrink",
  headChoice,
  "[&_[data-slot=choice-trigger]]:min-h-11 [&_[data-slot=choice-trigger]]:px-2 [&_[data-slot=choice-trigger]]:text-ink [&_[data-slot=choice-option]]:min-h-11",
);
// Panels open in drawers of their own over it (see panel.tsx); it stays
// where it is under them, only dimmed. At full height it stops 8px under
// the bar (`mapBar`), which stays over it.
const explorerDrawerClasses = cx(
  mobileDrawerClasses,
  "[--drawer-content-max-height:calc(100dvh_-_60px_-_env(safe-area-inset-top))]!",
  "data-panel-open:brightness-95",
  // As the page opens, at the middle height (`middleSnapPoint`): its
  // height, 60px short of the screen's, less the 58% that shows. The
  // server renders it there; see `useMeasured` in drawer.tsx.
  "data-unmeasured:[--drawer-initial-offset:calc(42dvh_-_60px_-_env(safe-area-inset-top))]",
);

// Sized to the snap point the drawer rests at, so the list's end shows
// clear of the break line along its bottom; see `restOffset` on
// DrawerContent. Never shorter than its head (52px and its rule),
// which is all it shows folded.
const mobileDrawerInnerClasses = [
  "min-h-[53px] flex-none overflow-hidden",
  "h-[calc(100%_-_12px_-_var(--drawer-rest-offset)_-_var(--sheet-gap,0px))]",
  // As the page opens, for the offset it opens at.
  "in-data-unmeasured:[--drawer-rest-offset:var(--drawer-initial-offset)]",
  "pb-[env(safe-area-inset-bottom)]",
].join(" ");

// Panels closed at first paint load apart, after the page is up (see
// `usePreloadPanels`), or at once when the URL opens one: server-rendered,
// a panel's code comes with the page.
const AccountPanel = dynamic(() => import("./account-panel"));
const SignOutPrompt = dynamic(() => import("./sign-out-prompt"));
const ProjectEditor = dynamic(() => import("./project-editor"));
const SavedProjects = dynamic(() => import("./saved-projects"));
const DataDownload = dynamic(() => import("./data-download"));
const AlertList = dynamic(() => import("./alert-list"));
const ProfileOverlay = dynamic(() => import("./profile-overlay"));
const SuggestionList = dynamic(() => import("./suggestion-list"));
// Moderators' OSM mode, only while it is on.
const OsmPanel = dynamic(() => import("./osm-panel").then((m) => m.OsmPanel));
// A transit station's departures, or a stretch of line's frequencies, once
// the layer is on.
const TransitPanel = dynamic(() => import("./transit-panel").then((m) => m.TransitPanel));
const TransitSectionPanel = dynamic(() =>
  import("./transit-panel").then((m) => m.TransitSectionPanel),
);
// An open project: its code (with the discussion, relations and the
// editor's state) loads ahead while the page is idle (`panelModules`), or
// with the page when the URL opens one: the server preloads it, and this
// module waits for it, so the page hydrates the project the server
// rendered in place. Rendered by React.lazy only until it has loaded:
// a lazy component suspends on its first render even then, and an update
// reaching the server's HTML before it resumed would render it anew.
type PostModule = typeof import("./project-post");
let postCode: Promise<PostModule> | null = null;
let postModule: PostModule | null = null;
const loadPost = () =>
  (postCode ??= import("./project-post").then((loaded) => (postModule = loaded)));
const LazyPost = lazy(loadPost);
if (typeof window !== "undefined" && window.location.pathname.startsWith("/prosjekt/"))
  await loadPost().catch(() => {});
function ProjectPost(props: ComponentProps<PostModule["default"]>) {
  const Loaded = postModule?.default;
  return Loaded ? <Loaded {...props} /> : <LazyPost {...props} />;
}
const panelModules = [
  loadPost,
  () => import("./project-fields"),
  () => import("./saved-projects"),
  () => import("./alert-list"),
  () => import("./profile-overlay"),
  () => import("./account-panel"),
  () => import("./account-settings"),
  () => import("./sign-out-prompt"),
  () => import("./project-editor"),
  () => import("./suggestion-list"),
  () => import("./login-prompt"),
];
let panelsPreloaded = false;
// Settled once the map is up (`onMapReady`), so the panels' code doesn't
// compete with the map's for the network and the main thread.
let mapUp: () => void = () => {};
const mapIsUp = new Promise<void>((resolve) => (mapUp = resolve));
/**
 * Loads the panels' code one at a time when the browser is idle, from the
 * first input or a while after the page and the map have loaded, so opening
 * one later doesn't wait on the network and the first paint doesn't wait on
 * them.
 */
function usePreloadPanels() {
  useEffect(() => {
    if (panelsPreloaded) return;
    panelsPreloaded = true;
    const idle = (run: () => void) =>
      "requestIdleCallback" in window
        ? requestIdleCallback(run, { timeout: 2000 })
        : setTimeout(run, 50);
    const queue = [...panelModules];
    const next = () => {
      const load = queue.shift();
      if (load)
        idle(
          () =>
            void load()
              .catch(() => {})
              .then(next),
        );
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
    const start = () => (timer = setTimeout(begin, 4000));
    for (const type of intents)
      window.addEventListener(type, begin, { passive: true });
    const loaded =
      document.readyState === "complete"
        ? Promise.resolve()
        : new Promise((resolve) =>
            window.addEventListener("load", resolve, { once: true }),
          );
    // A map that never comes up holds them back a while at most.
    const mapOrLate = Promise.race([
      mapIsUp,
      loaded.then(() => new Promise((resolve) => setTimeout(resolve, 10000))),
    ]);
    void Promise.all([loaded, mapOrLate]).then(() => {
      if (!started) start();
    });
  }, []);
}
// The map only renders once the page has hydrated; its code is fetched
// meanwhile, as soon as this module runs in the browser, so it's ready then.
let mapCode: Promise<typeof import("./project-map")> | null = null;
const loadMap = () => (mapCode ??= import("./project-map"));
if (typeof window !== "undefined") void loadMap();
const ProjectMap = dynamic(() => loadMap(), {
  ssr: false,
  loading: () => (
    <div className="absolute inset-0 z-[700] flex flex-col items-center justify-center gap-[15px] bg-surface-muted text-ui text-muted">
      <MapIcon size={24} />
      <span>Laster kartet …</span>
    </div>
  ),
});

/**
 * Memoized: its props only change when the route does, so the layout's own
 * re-renders (such as Next.js syncing the URL the map writes) pass it by.
 */
export default memo(function Explorer({
  initialProjectId,
  initialProfile,
  initialPanel,
  initialSearch = "",
  mobileHint = false,
}: {
  initialProjectId?: string;
  initialProfile?: string;
  /** A sidebar panel with a route of its own, such as `/forslag`. */
  initialPanel?: "suggestions";
  /** The query string the page was opened with: filters and map position. */
  initialSearch?: string;
  /** From the request's user agent, so phones render mobile on the server. */
  mobileHint?: boolean;
}) {
  usePreloadPanels();
  const isMobile = useMediaQuery(mobileQuery, mobileHint);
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
  // as it closes (see `backToFullList`); from under a folded project, the
  // list rises behind it, unseen, once it is up.
  const meetPost = useRef(false);
  const meetPending = useRef(false);
  const raiseBehindPost = useRef(false);
  // A project folded over the map has the list folded under it; the list
  // comes back up to the middle height as the project closes.
  const listUnderFolded = useRef(false);
  // Opened over the folded list, a project leaves it folded: closing the
  // project goes back to it.
  const listStaysFolded = useRef(false);
  // Opened from the full list, a project leaves it as it was: closing the
  // project takes the list back to full height, scrolled where it was, its
  // projects kept in place until it comes down over the map again.
  const backToFullList = useRef(false);
  const [snapInstantly, setSnapInstantly] = useState(false);
  // Coming down to meet a project, the list moves a little quicker than the
  // project rises, so it is out from under it first.
  const [meetQuickly, setMeetQuickly] = useState(false);
  useEffect(() => {
    if (!meetQuickly) return;
    const timer = window.setTimeout(() => setMeetQuickly(false), meetTime);
    return () => window.clearTimeout(timer);
  }, [meetQuickly]);
  useLayoutEffect(() => {
    if (!snapInstantly) return;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setSnapInstantly(false));
    });
    return () => cancelAnimationFrame(frame);
  }, [snapInstantly]);
  const drawerContentRef = useRef<HTMLDivElement>(null);
  const drawerHandleRef = useRef<HTMLButtonElement>(null);
  const projectTriggerRef = useRef<HTMLElement | SVGElement | null>(null);
  const {
    user,
    canModerate,
    setMemberView,
    requireLogin,
    openLogin,
  } = useAuth();
  const {
    projects,
    saved,
    activity,
    mutate,
    refresh,
    suggest,
    suggestions,
    reviewed,
    alerts,
    checks,
  } = useCommunity();
  /** A project's page, named by its title. */
  const pathOf = (id: string) =>
    projectHref(id, projects.find((project) => project.id === id)?.slug);
  const { news, markSeen } = useUnread();
  const [initial] = useState(() =>
    parseExploreState(new URLSearchParams(initialSearch)),
  );
  const [query, setQuery] = useState(initial.query);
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
  // Desktop: the suggestion list as a sidebar panel (`/forslag`).
  // Guests opening its link get the login prompt over the list instead.
  const [suggestionsOpen, setSuggestionsOpen] = useState(
    initialPanel === "suggestions" && Boolean(user?.username),
  );
  // Which of its tabs it opens on: the queue, or Ettersyn.
  const [suggestionsTab, setSuggestionsTab] = useState<"checks">();
  const [selectedId, setSelectedId] = useState<string | null>(
    initialProjectId || null,
  );
  // Where in the project to open: an update, or a comment in the discussion.
  const [postTarget, setPostTarget] = useState<PostTarget>({});
  const [postId, setPostId] = useState<string | null>(initialProjectId || null);
  // Phones: a project opened from the map or the list opens at the middle
  // height, over the map centered on it; dragged up, it takes the full height.
  const [postSnap, setPostSnap] = useState<{
    id: string;
    point: DrawerSnapPoint;
  } | null>(null);
  // Desktop: the explorer list hidden, the map at full width. Panels still
  // open at normal width over the map, and closing them returns here.
  // Desktop: where the editor draws a project (see `DrawSurfaceContext`).
  const [drawSurface, setDrawSurface] = useState<HTMLElement | null>(null);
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
  const timeTravel = useTimeTravel({ projects, initialYear: initial.year });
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
  const collapsed = collapsedPref || osmFocus;
  const sidebarMode: SidebarMode = collapsed ? "collapsed" : "normal";
  const panelRef = useRef<HTMLElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const { modeFrom, animateFrom, explorerHidden } = useSidebarMode({
    panelRef,
    sidebarMode,
  });
  // A resized sidebar only changes what lies over the map, so what stands
  // clear of it (legend, Tidsreise, the drawing map) lays out again once it
  // settles.
  const [, setPanelResized] = useState(0);
  // The toggle in the tabs' line, and the one on the collapsed corner card:
  // each hands focus to the other.
  const listToggleRef = useRef<HTMLButtonElement>(null);
  const cornerToggleRef = useRef<HTMLButtonElement>(null);
  const toggleFocus = useRef(false);
  // The place shown in "Velg sted". It follows the map's view, and picking
  // one moves the map there.
  const [place, setPlace] = useState(
    () =>
      findPlace(initial.place ?? "")?.name ??
      (placeParts(initial.place ?? "").length ? initial.place! : ""),
  );
  // A picked place holds while the map flies there.
  const placeHold = useRef<{ name: string; until: number } | null>(null);
  const lastZoom = useRef<number | null>(null);
  const [profileName, setProfileName] = useState<string | null>(
    initialProfile || null,
  );
  const [modal, setModal] = useState<"profile" | null>(null);
  const [signOutOpen, setSignOutOpen] = useState(false);
  // Phones, signed out: the account tile's settings drawer.
  const [settingsSheetOpen, setSettingsSheetOpen] = useState(false);
  // Phones: a profile's drawer, and one's own, rests at the middle height or
  // the full one; swiped down from the middle, it closes. One the page was
  // opened on stands at full height, as the server renders it.
  const [profileSnap, setProfileSnap] = useState<DrawerSnapPoint>(
    initialProfile ? 1 : middleSnapPoint,
  );
  const [accountSnap, setAccountSnap] =
    useState<DrawerSnapPoint>(middleSnapPoint);
  // The account panel opens on the profile, or on its settings; `n` starts
  // it afresh when the menu picks one while it is open.
  const [accountStart, setAccountStart] = useState<{
    view: "profile" | "settings";
    n: number;
  }>({ view: "profile", n: 0 });
  const [editorOpen, setEditorOpen] = useState(false);
  // What a new project starts from, such as a road from OpenStreetMap;
  // a new key starts the editor afresh.
  const [editorSeed, setEditorSeed] = useState<{
    key: number;
    draft?: Partial<Project>;
    /** Where its drawing map opens, such as a right-clicked spot. */
    view?: MapView;
  }>({ key: 0 });
  // The desktop map's right-click menu, while open.
  const [mapMenu, setMapMenu] = useState<MapContextMenuAt | null>(null);
  // The editor's own close, which asks before dropping a draft.
  const editorClose = useRef<(() => void) | null>(null);
  const editorDirty = useRef<(() => boolean) | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  // What was typed into the search before the page hydrated: React leaves
  // the field's text as it hydrates, but not in `query`, so the next render
  // would wipe it.
  useLayoutEffect(() => {
    const typed = searchRef.current?.value;
    if (typed) setQuery(typed);
  }, []);
  const filterButtonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLElement>(null);

  // The map is the place filter: the list holds what its view covers.
  const mapApi = useRef<MapApi | null>(null);
  // What was asked of the map before it was up (a place picked, a search's
  // hits framed): the page hydrates before the map's code is in, so on a
  // slow phone a pick can come first. Done once the map is ready, in place
  // of the address's own framing.
  const beforeMap = useRef<((api: MapApi) => void) | null>(null);
  const withMap = (act: (api: MapApi) => void) => {
    if (mapApi.current) act(mapApi.current);
    else beforeMap.current = act;
  };
  // Every view the map settles on lands in this ref. React only hears of
  // one when the projects in it change.
  const mapViewRef = useRef<MapViewChange | null>(null);
  const [viewBounds, setViewBounds] = useState<Bounds | null>(null);
  // None before the first view, which may have no projects in it.
  const inViewKey = useRef<string | null>(null);
  // Desktop: framing an open project moves the map, but the list behind the
  // panel keeps the area it was opened from, so it returns unchanged.
  const [frozenBounds, setFrozenBounds] = useState<Bounds | null>(null);
  const postView = useRef<{
    id: string;
    before: MapViewChange | null;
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
    // The list slides aside or back as the mode turns on or off.
    beforeToggle: () => {
      if (!isMobile && !collapsedPref) animateFrom();
    },
  });

  // Trains, metros, trams and boats over the map, with live departures. A
  // station or a stretch of line picked on the map opens as a panel, in a
  // project's place; on phones its sheet rests at the middle height, the
  // pick moved clear above it, and a tap on the map away from the layer
  // closes it, as it does a project opened from the map.
  const [transitSnap, setTransitSnap] =
    useState<DrawerSnapPoint>(middleSnapPoint);
  const transit = useTransit({
    onPick: () => {
      if (postId) closePost(false);
      if (!transit.pick) setTransitSnap(middleSnapPoint);
    },
    cover: () => {
      if (isMobile) {
        const height = window.innerHeight;
        return {
          left: 0,
          right: window.innerWidth,
          // The map's credits ride the sheet's top edge.
          top: height - middleMapInset() - 32,
          bottom: height,
        };
      }
      // Its panel lies in the sidebar, over the map's left edge.
      return { left: 0, right: sidebarCover(), top: 0, bottom: window.innerHeight };
    },
    closeOnMapTap: isMobile,
  });
  // Its panel's code, once the layer is on, so a station opens at once.
  useEffect(() => {
    if (transit.on) void import("./transit-panel");
  }, [transit.on]);

  // The layer menu's switches: projects, the legend, transit (and its
  // lines and vehicles while it's on), and moderators' OSM mode.
  const mapOverlays = useMemo(
    () => [
      {
        label: "Prosjekter",
        icon: <ShapesIcon size={18} />,
        on: !projectsHidden,
        onToggle: () => storeProjectsHidden(!projectsHidden),
        quiet: true,
      },
      {
        label: "Tegnforklaring",
        icon: <ListIcon size={18} />,
        on: legendShown,
        onToggle: () => storeLegend(!legendShown),
        quiet: true,
      },
      {
        label: "Tidsreise",
        icon: <EventScheduleIcon size={18} />,
        on: timeTravel.on,
        onToggle: timeTravel.toggle,
      },
      {
        label: "Kollektivtransport",
        icon: <TramIcon size={18} />,
        on: transit.on,
        onToggle: transit.toggle,
      },
      // While it's on, its lines and its vehicles apart.
      ...(transit.on
        ? [
            {
              label: "Linjer",
              icon: <DirectionCurveIcon size={16} />,
              on: transit.network,
              onToggle: transit.toggleNetwork,
              quiet: true,
              nested: true,
            },
            {
              label: "Kjøretøy",
              icon: <BusIcon size={16} />,
              on: transit.vehicles,
              onToggle: transit.toggleVehicles,
              quiet: true,
              nested: true,
            },
          ]
        : []),
      ...(osm.allowed
        ? [
            {
              label: "Nye veier og baner",
              icon: <HelmetIcon size={18} />,
              on: osm.on,
              onToggle: osm.toggle,
            },
          ]
        : []),
    ],
    [
      projectsHidden,
      legendShown,
      timeTravel.on,
      timeTravel.toggle,
      transit.on,
      transit.toggle,
      transit.network,
      transit.toggleNetwork,
      transit.vehicles,
      transit.toggleVehicles,
      osm.allowed,
      osm.on,
      osm.toggle,
    ],
  );

  const openSearch = useCallback(() => {
    if (postId || profileName || modal || savedOnly || suggestionsOpen) return;
    // A collapsed list comes back to show what it finds.
    if (!isMobile)
      flushSync(() => {
        if (storedCollapsed()) storeCollapsed(false);
      });
    searchRef.current?.focus({ preventScroll: true });
  }, [isMobile, modal, postId, profileName, savedOnly, suggestionsOpen]);

  const { syncUrl, syncSoon, withSearch } = useUrlSync({
    state: {
      query,
      status,
      category,
      sort,
      year: timeTravel.on ? timeTravel.year : undefined,
    },
    view: () => mapViewRef.current ?? initial.view,
    paused: () => steppingBack.current,
  });
  // The open project's address follows its slug: after it's renamed, or
  // when it was opened by one it had before.
  const openSlug = projects.find((project) => project.id === postId)?.slug;
  useEffect(() => {
    const shown = routeParam(window.location.pathname, "/prosjekt/");
    if (!postId || !openSlug || shown === undefined || shown === openSlug) return;
    if (steppingBack.current) return;
    replaceUrl(withSearch(projectHref(postId, openSlug)));
  }, [postId, openSlug, withSearch]);

  function enterPostView(id: string, frame = true) {
    // Phones keep the view to return to; the list follows the map there.
    if (!isMobile && !postView.current && mapViewRef.current)
      setFrozenBounds(listBoundsOf(mapViewRef.current));
    // Phones: what of the map is in sight above the list right now, which its
    // last view may predate if the list has changed height since.
    const view = mapViewRef.current;
    postView.current = {
      id,
      before: postView.current
        ? postView.current.before
        : view && isMobile && mapApi.current
          ? { ...view, bounds: mapApi.current.boundsAbove(mapInset.current) }
          : view,
    };
    if (isMobile) return;
    const project = projects.find((item) => item.id === id);
    // Clear of the panel, over the map's left edge (`leftInset`).
    if (frame && project)
      mapApi.current?.fit(framePoints(project, projects));
  }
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
    // Back to where the project was opened from; the list follows when the
    // map settles. Opened by link, the list takes the area around it.
    // Phones: the list may come to rest at another height than it had, so
    // the middle of what was in sight comes back above where it will rest,
    // at the zoom it had.
    if (view.before && isMobile)
      mapApi.current?.show(
        view.before,
        view.before.bounds,
        listMapInset(listPointAfterPost()),
      );
    else if (view.before) mapApi.current?.show(view.before);
    else setFrozenBounds(null);
    // The folded list shows only its filters, so it stays at its top.
    if (isMobile && snapPoint === compactSnapPoint) return;
    requestAnimationFrame(() =>
      listRef.current
        ?.querySelector(`[data-card-id="${CSS.escape(view.id)}"]`)
        ?.scrollIntoView({ block: "nearest" }),
    );
  }

  const onPopState = useEffectEvent(() => {
    // Stepped back out of the explorer, to a page of its own: Next.js takes
    // it from here.
    if (!isExplorerPath(pathSegments(window.location.pathname))) return;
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
      after?.();
    });
    const path = window.location.pathname;
    // Forslag stays open under what was opened from it.
    setSuggestionsOpen(
      path === "/forslag" || Boolean(window.history.state?.suggestionsBelow),
    );
    const profile = routeParam(path, "/profil/");
    if (profile) {
      // Moving forward into a profile keeps whatever it was opened over.
      setProfileName(profile);
      setPostId(window.history.state?.profileOver ?? null);
      return;
    }
    const next = routeProjectId(path, projects) ?? null;
    setProfileName(null);
    setPostId(next);
    setSelectedId(next);
    if (next && next !== postId) enterPostView(next);
    else if (!next) leavePostView();
  });
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if (
        event.key === "/" &&
        !(event.target instanceof HTMLInputElement) &&
        !(event.target instanceof HTMLTextAreaElement) &&
        !document.querySelector("dialog[open]")
      ) {
        event.preventDefault();
        openSearch();
      }
    };
    window.addEventListener("keydown", keys);
    window.addEventListener("popstate", onPopState);
    return () => {
      window.removeEventListener("keydown", keys);
      window.removeEventListener("popstate", onPopState);
    };
  }, [openSearch]);

  const savedIds = useMemo(() => new Set(saved), [saved]);
  const savedProjects = useMemo(
    () => projects.filter((project) => savedIds.has(project.id)),
    [projects, savedIds],
  );

  // Before the map reports its view (and on the server) the list covers
  // Norway.
  const listBounds = frozenBounds ?? viewBounds;
  // A search lists every hit, wherever it is; the map follows them.
  const searching = query.trim() !== "";
  const {
    placesOf,
    matching,
    mapProjects,
    needle,
    searchHits,
    listed: yearListed,
    offMap: yearOffMap,
    outsideHits,
  } = useProjectList({
    // In Tidsreise, those there in the year, in their status then.
    projects: timeTravel.projects,
    activity,
    query,
    status,
    category,
    sort,
    selectedId,
    bounds: searching ? null : listBounds,
    place: "",
    nearby: listBounds && !searching ? place : "",
  });
  // Tidsreise's "N åpner i 2030" pressed: only what's done that year.
  const openingOnly = timeTravel.openingOnly;
  const listedProjects = useMemo(
    () => (openingOnly ? yearListed.filter(isOpening) : yearListed),
    [openingOnly, yearListed],
  );
  const offMapProjects = useMemo(
    () => (openingOnly ? yearOffMap.filter(isOpening) : yearOffMap),
    [openingOnly, yearOffMap],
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
  // Projects switched off in the layer menu: only the open one (and an open
  // programme's sections) stays on the map, so it still shows where it lies,
  // in Tidsreise even in a year it isn't there.
  const shownMapProjects = useMemo(() => {
    const shown =
      projectsHidden || openingOnly
        ? mapProjects.filter(
            (project) =>
              project.id === selectedId ||
              openSections.includes(project.id) ||
              (!projectsHidden && isOpening(project)),
          )
        : mapProjects;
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
  }, [projectsHidden, openingOnly, mapProjects, projects, selectedId, openSections]);

  // The project and profile panels keep theirs while sliding away.
  const [panelPostId, setPanelPostId] = useState(postId);
  if (postId && postId !== panelPostId) setPanelPostId(postId);
  const [panelProfileName, setPanelProfileName] = useState(profileName);
  if (profileName && profileName !== panelProfileName)
    setPanelProfileName(profileName);
  const found = projects.find((project) => project.id === panelPostId);
  // A project deleted while open keeps showing until its panel has closed.
  const [heldPost, setHeldPost] = useState(found);
  if (found && found !== heldPost) setHeldPost(found);
  const post = found ?? (heldPost?.id === panelPostId ? heldPost : undefined);
  useDocumentTitle({
    project: postId ? found?.title : undefined,
    profile: profileName,
    suggestions: suggestionsOpen,
  });

  // The panel stack over the explorer, bottom to top: layers in the sidebar
  // on desktop, drawers on phones. A header page (Lagret, Forslag, your
  // profile) can hold a project, which can hold a profile.
  const section: Layer | null = suggestionsOpen
    ? "suggestions"
    : modal === "profile"
      ? "account"
      : savedOnly
        ? "saved"
        : alertsOpen
          ? "alerts"
          : null;
  const liveLayers: Layer[] = [
    ...(section ? [section] : []),
    ...(transit.pick ? ["transit" as const] : []),
    ...(postId ? ["project" as const] : []),
    ...(profileName ? ["profile" as const] : []),
    ...(editorOpen && user ? ["editor" as const] : []),
  ];
  const topLayer = liveLayers.at(-1) ?? null;
  const { layers, exiting, held, setHeld, exited, leaving, rememberTrigger } =
    usePanelLayers({
      live: liveLayers,
      isMobile,
      panelRef,
    });
  const panelClosing = !postId && leaving("project");
  if (!postId && !panelClosing && panelPostId) setPanelPostId(null);
  if (!profileName && !leaving("profile") && panelProfileName)
    setPanelProfileName(null);
  // The station's panel keeps it while sliding away.
  const [panelPick, setPanelPick] = useState(transit.pick);
  if (transit.pick && transit.pick !== panelPick) setPanelPick(transit.pick);
  if (!transit.pick && !leaving("transit") && panelPick) setPanelPick(null);
  // The places any project is in, for a view with none in it.
  const placesWithProjects = useMemo(
    () => new Set([...placesOf.values()].flat()),
    [placesOf],
  );
  function projectsInView(view: MapViewChange) {
    return projects.filter((project) => projectInBounds(project, view.bounds));
  }
  /** The map has settled on a view: the list and the place follow it. */
  function onMapView(view: MapViewChange) {
    mapGesture.current = false;
    mapViewRef.current = view;
    const bounds = listBoundsOf(view);
    // On desktop the place is named from what the list takes too, so it
    // stays as it is when a collapsed sidebar comes back.
    const shown = isMobile
      ? projectsInView(view)
      : projects.filter((project) => projectInBounds(project, bounds));
    const listed =
      bounds === view.bounds || !isMobile
        ? shown
        : projects.filter((project) => projectInBounds(project, bounds));
    const key = listed.map((project) => project.id).join();
    // Desktop: an open project holds the list where it was (frozenBounds);
    // the view it settles on applies once the project closes.
    const held = !isMobile && postView.current && frozenBounds;
    const settle = () => {
      if (!held && key !== inViewKey.current) {
        inViewKey.current = key;
        setViewBounds(bounds);
      }
      followPlace(view, shown);
      if (!postView.current && !backToFullList.current) setFrozenBounds(null);
    };
    // On phones the list was folded out of sight while the map moved, so
    // it lands a frame or two later as well: rendered at the gesture's end
    // with the map's own redraw, it held up that frame.
    if (isMobile) startTransition(settle);
    else settle();
    syncSoon();
  }
  /**
   * What the list takes of a view. On phones it holds what the folded list
   * leaves in sight, at every height, so raising the list over the map
   * keeps the rows it had rather than swapping out those it comes up over.
   * On desktop it holds what the sidebar leaves in sight, collapsed too, so
   * expanding it shuffles nothing.
   */
  function listBoundsOf(view: MapViewChange) {
    if (!mapApi.current) return view.bounds;
    if (isMobile) return mapApi.current.boundsAbove(compactMapInset);
    return mapApi.current.boundsAbove(0, sidebarCover());
  }
  /** Beside the map, "Velg sted" names the place the view shows. */
  function followPlace(view: MapViewChange, shown?: ListProject[]) {
    // An open project's framing is passing. Under the full drawer the map
    // is out of sight.
    if (postView.current) return;
    if (isMobile && snapRef.current === 1) return;
    const previousZoom = lastZoom.current ?? view.zoom;
    lastZoom.current = view.zoom;
    const hold = placeHold.current;
    if (hold && Date.now() < hold.until) return setPlace(hold.name);
    placeHold.current = null;
    shown ??= projectsInView(view);
    const inView = shown.map((project) => placesOf.get(project.id) ?? []);
    setPlace(
      placeInView(inView, view.zoom, place, previousZoom, {
        center: view.center,
        withProjects: placesWithProjects,
      }),
    );
  }
  // The drawer's height changes what of the map is in sight, and so the
  // place "Velg sted" names; the list holds what the folded drawer leaves in
  // sight at every height (see `listBoundsOf`). Under the full drawer the map
  // is out of sight: the place stays as it was.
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
  /** Moves the map to a place, or out to Norway for none. */
  function goToPlace(name: string) {
    setPlace(name);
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
  useLayoutEffect(() => {
    pickPlaceLatest.current = goToPlace;
  });
  const choosePlace = useCallback(
    (name: string) =>
      name === nearMeValue ? locateLatest.current() : pickPlaceLatest.current(name),
    [],
  );
  // "Nær meg": the map about 10 km round where one is, the place no
  // filter (Norge) until the view names one.
  const [locating, setLocating] = useState(false);
  function locate() {
    const failed = () => {
      setLocating(false);
      notify("Fikk ikke tilgang til posisjonen din.", { error: true });
    };
    if (!("geolocation" in navigator)) return failed();
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      ({ coords: { latitude, longitude } }) => {
        setLocating(false);
        // No place filter: the view names the place it comes to.
        setPlace("");
        placeHold.current = null;
        if (isMobile) {
          const point =
            snapPoint === compactSnapPoint ? compactSnapPoint : middleSnapPoint;
          setSnapPoint(point);
          mapInset.current = listMapInset(point);
        }
        const lat = nearMeReach / 111.32;
        const lng = lat / Math.cos((latitude * Math.PI) / 180);
        mapApi.current?.fit(
          [
            [latitude - lat, longitude - lng],
            [latitude - lat, longitude + lng],
            [latitude + lat, longitude - lng],
            [latitude + lat, longitude + lng],
          ],
          { maxZoom: 14 },
        );
      },
      failed,
      { timeout: 15000, maximumAge: 300000 },
    );
  }
  const locateLatest = useRef(locate);
  useLayoutEffect(() => {
    locateLatest.current = locate;
  });
  function onMapReady(api: MapApi) {
    mapApi.current = api;
    mapUp();
    // Phones: the first view came before the map could say what of it the
    // folded list leaves in sight (see `listBoundsOf`).
    if (isMobile && mapViewRef.current) onMapView(mapViewRef.current);
    // A card hovered while the map loaded.
    api.highlight(hoveredId.current);
    // Asked for while it loaded: that, rather than the address's framing
    // (a linked project still opens, unframed).
    const asked = beforeMap.current;
    beforeMap.current = null;
    if (asked) {
      if (initialProjectId) enterPostView(initialProjectId, false);
      return asked(api);
    }
    // A linked place, without a view of its own, frames the map.
    if (place && !initial.view && !initialProjectId) return goToPlace(place);
    // A project link frames its project, unless the URL already places the map.
    if (initialProjectId) enterPostView(initialProjectId, !initial.view);
  }
  /**
   * On phones, a tap on the map closes a project opened from it at once; a
   * drag or a pinch folds it instead (see `onMapGesture`).
   */
  function onMapTap() {
    setSelectedId(postId);
    if (postOverMap) closePost();
  }
  function foldPost() {
    if (postOverMap && postSnap?.point === middleSnapPoint)
      movePost(foldHeight());
  }
  /**
   * Moves a project resting over the map between its heights. Folded, the
   * list folds down behind it; unfolded, it comes back up behind it, so
   * closing the project leaves it where it was.
   */
  function movePost(point: DrawerSnapPoint) {
    const from = postSnap?.point;
    setPostSnap((current) => current && { ...current, point });
    if (listStaysFolded.current) return;
    if (isFolded(point)) {
      // Folded before the list was up behind it: it stays down, under the
      // project, and comes up as the project closes.
      backToFullList.current = false;
      meetPost.current = false;
      meetPending.current = false;
      raiseBehindPost.current = false;
      listUnderFolded.current = true;
      setSnapPoint(compactSnapPoint);
    } else if (from !== undefined && isFolded(from)) {
      listUnderFolded.current = false;
      setSnapPoint(middleSnapPoint);
    }
  }
  /**
   * Moved by hand while a project is open, the map stays where it was taken:
   * closing the project no longer returns it to where it was opened from.
   */
  function onMapMove() {
    if (!postView.current) return;
    postView.current.before = null;
    backToFullList.current = false;
  }
  /**
   * On phones, panning or zooming the map folds the list down out of its way.
   */
  function onMapGesture() {
    mapGesture.current = true;
    if (isMobile) foldPost();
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
  // A search frames its hits once the typing pauses, so a place's name
  // takes the map there; an open project keeps the map on itself.
  const hitsKey = needle
    ? `${needle}:${searchHits.map((project) => project.id).join()}`
    : "";
  const fitHits = useEffectEvent(() => {
    if (!needle || postView.current) return;
    const bottom = isMobile ? middleMapInset() : undefined;
    // A place's name frames the place, projects in it or not.
    const named = places.find(
      (candidate) => candidate.name.toLocaleLowerCase("nb") === needle,
    );
    const extent = named && placeExtent(named.name);
    if (extent)
      return withMap((api) => api.fit(extentPoints(extent), { bottom, maxZoom: 14 }));
    if (searchHits.length) fitProjects(searchHits, bottom);
  });
  useEffect(() => {
    if (!hitsKey) return;
    const timer = window.setTimeout(fitHits, 450);
    return () => window.clearTimeout(timer);
  }, [hitsKey]);

  function showProfile(username: string) {
    if (username === profileName) return;
    window.history[profileName ? "replaceState" : "pushState"](
      {
        profileOverlay: true,
        profileOver: postId,
        suggestionsBelow: suggestionsOpen,
      },
      "",
      withSearch(profileHref(username)),
    );
    setModal(null);
    if (!profileName) setProfileSnap(middleSnapPoint);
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
  const onOpenProject = useEffectEvent((event: Event) =>
    openPost((event as CustomEvent<string>).detail),
  );
  useLayoutEffect(() => {
    window.addEventListener(openProjectEvent, onOpenProject);
    return () => window.removeEventListener(openProjectEvent, onOpenProject);
  }, []);
  // Forslag's link, opened without an account: the list, and why not.
  const askForSuggestions = useEffectEvent(() => {
    replaceUrl(withSearch("/"));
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
        withSearch(postId ? pathOf(postId) : "/"),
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
    window.history.replaceState(
      { projectOverlay: overlay, suggestionsBelow: suggestionsOpen },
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
  // the list's, or a project's or a station's resting at the middle height
  // above it. Above
  // the middle stop, where the drawer would cover them, they fade out
  // instead of riding up.
  const {
    slot: controlsSlot,
    node: controlsSlotNode,
    follow: followDrawer,
  } = useControlsSlot();
  const {
    slot: postControlsSlot,
    node: postControlsSlotNode,
    follow: followPostDrawer,
  } = useControlsSlot();
  const {
    slot: stationControlsSlot,
    node: stationControlsSlotNode,
    follow: followStationDrawer,
  } = useControlsSlot();
  // Phones: a station's departures resting at the middle height.
  const stationOverMap =
    isMobile && topLayer === "transit" && transitSnap !== 1;
  // Phones: a project resting at the middle height, the map above it.
  const postOverMap =
    isMobile &&
    topLayer === "project" &&
    postSnap?.id === postId &&
    postSnap.point !== 1;
  // What of the map's bottom a drawer covers, for framing and the list.
  const mapInset = useRef(compactMapInset);
  const listAtMiddle = isMobile && snapPoint === middleSnapPoint;
  const postFolded =
    postOverMap && postSnap && isFolded(postSnap.point)
      ? Number.parseInt(String(postSnap.point))
      : 0;
  useLayoutEffect(() => {
    mapInset.current = postFolded
      ? postFolded
      : postOverMap || stationOverMap || listAtMiddle
        ? middleMapInset()
        : compactMapInset + (timeTravel.on ? timeTravelRow : 0);
  }, [postOverMap, stationOverMap, postFolded, listAtMiddle, timeTravel.on]);
  const mobileMapInset = useCallback(() => mapInset.current, []);
  // A project closed before the list reached it, or while folded over it,
  // leaves the list at the middle height all the same.
  function listRisesAfterPost() {
    return (
      meetPost.current ||
      meetPending.current ||
      raiseBehindPost.current ||
      listUnderFolded.current
    );
  }
  /** Where the list comes to rest once the open project closes. */
  function listPointAfterPost() {
    if (backToFullList.current) return 1;
    return listRisesAfterPost() ? middleSnapPoint : snapPoint;
  }
  useLayoutEffect(() => {
    if (!postId) listStaysFolded.current = false;
    if (postId || !(backToFullList.current || listRisesAfterPost())) return;
    meetPost.current = false;
    meetPending.current = false;
    raiseBehindPost.current = false;
    listUnderFolded.current = false;
    setSnapPoint(backToFullList.current ? 1 : middleSnapPoint);
  }, [postId]);

  function openPost(id: string, target: PostTarget = {}, overMap = false) {
    // Its code not loaded yet (it loads ahead while the page is idle): it
    // opens once it has, whole, rather than as an empty sheet that can't
    // take focus or Escape.
    if (!postModule) {
      void loadPost().then(
        () => openLatest.current(id, target, overMap),
        () => {},
      );
      return;
    }
    // The project folded over the map, tapped on it: it unfolds.
    if (isMobile && overMap && id === postId && postSnap?.id === id) {
      if (isFolded(postSnap.point)) movePost(middleSnapPoint);
      return;
    }
    setPostTarget(target);
    // It takes the place of a station's panel.
    transit.close();
    if (!(isMobile && overMap)) listStaysFolded.current = false;
    setPostSnap(isMobile && overMap ? { id, point: middleSnapPoint } : null);
    // Before the map moves, so closing returns to where it was.
    enterPostView(id);
    const project = projects.find((item) => item.id === id);
    if (isMobile && overMap) {
      // The list comes to the middle height behind it, unless it was folded
      // down, and the map centers the project above it.
      const folded = snapPoint === compactSnapPoint;
      meetPost.current = snapPoint === 1;
      if (snapPoint === 1 && !postId) {
        backToFullList.current = true;
        // The list behind the project keeps what it holds as the map moves.
        setFrozenBounds(frozenBounds ?? viewBounds);
      }
      raiseBehindPost.current = folded && listUnderFolded.current;
      listStaysFolded.current = folded && (!postId || listStaysFolded.current);
      mapInset.current = middleMapInset();
      if (project) mapApi.current?.center(framePoints(project, projects));
    }
    projectTriggerRef.current =
      document.activeElement instanceof HTMLElement ||
      document.activeElement instanceof SVGElement
        ? document.activeElement
        : null;
    // On desktop the panel it was opened from stays under it.
    if (isMobile) setModal(null);
    setPostId(id);
    setSelectedId(id);
    highlight(null);
    // Opened from the map over another project, it takes that one's place:
    // closing it goes back to what was under both.
    if (overMap && postId && !profileName)
      replaceUrl(withSearch(pathOf(id)));
    else
      window.history.pushState(
        { projectOverlay: true, suggestionsBelow: suggestionsOpen },
        "",
        withSearch(pathOf(id)),
      );
  }

  /**
   * The compact drawer hides the list, so focus returns to its handle.
   * `after` runs once the URL is back on the list.
   */
  function closePost(
    focusTrigger = !isMobile || snapPoint !== compactSnapPoint,
    after?: () => void,
  ) {
    const state = window.history.state ?? {};
    setPostId(null);
    setSelectedId(null);
    requestAnimationFrame(() => {
      const trigger = projectTriggerRef.current;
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
        withSearch(suggestionsOpen ? "/forslag" : "/"),
      );
      leavePostView();
      after?.();
    }
  }

  function toggleCollapsed() {
    toggleFocus.current =
      document.activeElement?.hasAttribute("data-sidebar-toggle") ?? false;
    animateFrom();
    storeCollapsed(sidebarMode !== "collapsed");
  }
  // Focus moves on to the toggle standing in the new mode.
  useLayoutEffect(() => {
    if (!toggleFocus.current) return;
    toggleFocus.current = false;
    const toggle = sidebarMode === "collapsed" ? cornerToggleRef : listToggleRef;
    toggle.current?.focus({ preventScroll: true });
  }, [sidebarMode]);

  // Opening a project, from anywhere, remembers it and reads what is new on
  // it, and so does activity that arrives while it stays open.
  const openNews = postId ? news.get(postId) : undefined;
  useEffect(() => {
    if (postId && projects.some((project) => project.id === postId))
      void markSeen(postId);
  }, [postId, openNews, projects, markSeen]);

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
    setStatus(defaultStatus);
    setCategory([]);
  }

  function showList() {
    setModal(null);
    setSavedOnly(false);
    setSnapPoint(1);
  }

  /** The logo's link: the list afresh, over all of Norway. */
  function goHome(event: ReactMouseEvent) {
    event.preventDefault();
    resetFilters();
    const norway = () => mapApi.current?.showNorway();
    if (postId) closePost(undefined, norway);
    else norway();
    showList();
  }
  const brand = (
    <Link
      className={cx(
        "group flex min-h-11 items-center whitespace-nowrap font-semibold text-ink",
        // The wordmark: condensed capitals, as a drawing's title block.
        "font-condensed text-xl tracking-[0.04em] uppercase",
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
  // sidebar folds. A short faint rule parts it from the search, as one
  // parts the search from the filters.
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
      <span aria-hidden="true" className="h-5 w-px shrink-0 self-center bg-ink/20" />
    </>
  );
  // Desktop: the search, the start of the box it shares with the filters
  // and place in the sidebar's bar. Escape empties it, then leaves it.
  const desktopSearch = (
    <div
      className={cx(
        // The bar's free width, so it stays put as the place beside it
        // changes its name.
        "relative isolate flex h-full min-w-0 flex-1 cursor-text items-center gap-2 pl-3 text-ink",
        // Its own part of the box, 4px in from the frame as the filters'
        // washes are: washed faintly under the pointer, a step more while
        // typing.
        "before:pointer-events-none before:absolute before:inset-1 before:-z-10",
        "not-focus-within:hover:before:bg-ink/[0.04] focus-within:before:bg-ink/[0.07]",
      )}
      data-search-field=""
      // A press around the words focuses them.
      onMouseDown={(event) => {
        if ((event.target as Element).closest("input, button")) return;
        event.preventDefault();
        searchRef.current?.focus({ preventScroll: true });
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        if (query) setQuery("");
        else searchRef.current?.blur();
      }}
    >
      <SearchIcon className="shrink-0" size={16} aria-hidden="true" />
      {/* The placeholder drawn under the field, so a narrow sidebar can
          shorten it to "Søk" (`narrow:` is a container query). */}
      {!query && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-0 left-[37px] flex items-center truncate text-ui text-muted"
          data-search-placeholder=""
        >
          <span className="truncate narrow:hidden">Søk prosjekt eller sted</span>
          <span className="hidden narrow:inline">Søk</span>
        </span>
      )}
      <input
        ref={searchRef}
        className="h-full min-w-0 flex-1 border-0 bg-transparent p-0 text-ui text-ink outline-none shadow-none"
        id="project-search"
        enterKeyHint="search"
        autoComplete="off"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        aria-label="Søk etter prosjekt eller sted"
        onKeyDown={(event) => {
          // Enter leaves it, keeping what it found.
          if (event.key !== "Enter") return;
          event.preventDefault();
          searchRef.current?.blur();
        }}
      />
      {query && (
        <button
          type="button"
          className={cx(tileCell, "h-full w-[38px] cursor-pointer")}
          aria-label="Tøm søk"
          data-tooltip="Tøm søk"
          onClick={() => {
            setQuery("");
            searchRef.current?.focus({ preventScroll: true });
          }}
        >
          <span className={cellWash}>
            <CloseIcon size={16} aria-hidden="true" />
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
  const filterButton = (
    <button
      ref={filterButtonRef}
      type="button"
      className={
        isMobile
          ? // At the end of the list's head, after the order, muted as it
            // is, its icon on the gutter.
            cx(
              "relative -mr-2.5 flex size-11 shrink-0 items-center justify-center [-webkit-tap-highlight-color:transparent]",
              filtersSet ? "text-ink" : "text-muted",
            )
          : // After the search, its wash 4px clear of the frame above and
            // below, as of the separator before it; named beside its icon
            // unless the sidebar is narrow.
            cx(tileCell, "h-full min-w-[42px] px-1")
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
          <SettingsAdjustIcon size={18} aria-hidden="true" />
        </span>
      ) : (
        <span
          className={labelWash}
        >
          <span className="relative flex">
            <SettingsAdjustIcon size={16} aria-hidden="true" />
            {filtersSet && (
              <span
                aria-hidden="true"
                className="absolute -top-1.5 -right-2 size-2 box-content border-[1.5px] border-surface bg-accent"
              />
            )}
          </span>
          <span className="narrow:hidden" data-tooltip-label="">Filtre</span>
        </span>
      )}
      {isMobile && filtersSet && (
        <span
          aria-hidden="true"
          className="absolute top-2 right-2 size-2 box-content border-[1.5px] border-surface bg-accent"
        />
      )}
    </button>
  );
  // The main cities, then other cities and counties with projects, A–Å;
  // `PlaceSelect` puts those pinned above them.
  const placeOptions = useMemo(() => {
    const listed = new Set(
      projects.flatMap((project) => placesOf.get(project.id) ?? []),
    );
    for (const part of placeParts(place)) listed.add(part.name);
    const option = (name: string) => ({
      value: name,
      label: name,
      pinnable: true,
    });
    return [
      {
        value: nearMeValue,
        label: locating ? "Finner deg …" : "Nær meg",
        icon: <LocateIcon size={16} aria-hidden="true" />,
      },
      { value: "", label: "Norge" },
      ...mainCities.map(option),
      ...places
        .filter(({ name }) => listed.has(name) && !mainCities.includes(name))
        .map(({ name }) => name)
        .sort((a, b) => a.localeCompare(b, "nb"))
        .map((name, index) => ({ ...option(name), divider: index === 0 })),
    ];
  }, [locating, place, placesOf, projects]);
  // With every match in sight, the view is as good as all of Norway.
  const allInView = useMemo(
    () =>
      !listBounds ||
      matching.every((project) => projectInBounds(project, listBounds)),
    [listBounds, matching],
  );
  // A search looks through all of Norway, whatever the view.
  const placeFallback = allInView || searching ? "Norge" : "Velg sted";
  // Every status shown is no filter; the last one shown can't be hidden.
  const statusValue = status.length ? status : statusOrder;
  // Ticks as boxes do: one ticked off hides its status. (The chips under
  // the count press otherwise, see `pressStatus`.)
  const pickStatus = useCallback((next: string[]) => {
    if (next.length === 0) return;
    setStatus(next);
  }, []);
  // Phones: the place the list shows, leading the sheet's head as its
  // title, its name on the gutter.
  const mobilePlace = (
      <PlaceSelect
        label="Sted"
        goTo
        current={place}
        value={place}
        triggerLabel={locating ? "Finner deg …" : place || placeFallback}
        onChange={choosePlace}
        className={cx(inlineChoiceClasses, "mr-0 -ml-2")}
        options={placeOptions}
      />
  );
  const shownStatuses = statusOrder.filter((value) =>
    statusValue.includes(value),
  );
  // The filters set, as the count names them: the categories, then the
  // statuses shown.
  const filterNames = [
    ...(category.length ? [categorySummary(category)] : []),
    ...(statusChanged
      ? [
          shownStatuses.length <= 2
            ? shownStatuses.map((value) => statuses[value].label).join(", ")
            : `${shownStatuses.length} av ${statusOrder.length} statuser`,
        ]
      : []),
  ];
  const filterSections: FilterSection[] = [
    {
      id: "category",
      label: "Kategori",
      summary: category.length ? categorySummary(category) : "Alle",
      content: (
        <CategoryFilter
          compact={!isMobile}
          value={category}
          onChange={setCategory}
        />
      ),
    },
    {
      id: "status",
      label: "Status",
      summary:
        shownStatuses.length === statusOrder.length
          ? "Alle"
          : shownStatuses.length === 1
            ? statuses[shownStatuses[0]].label
            : `${shownStatuses.length} av ${statusOrder.length}`,
      content: (
        <ChoiceSelect
          inline
          compact={!isMobile}
          label="Prosjektstatus"
          multiple
          value={statusValue}
          onChange={pickStatus}
          options={statusOptions}
        />
      ),
    },
  ];
  const filterSheet = filterSheetOpen && (
    <FilterSheet
      label="Filtre"
      title="Filtrer prosjekter"
      onClose={() => setFilterSheetOpen(false)}
      // Undoes the filters, not the search, which has its own ✕.
      onReset={filtersSet ? resetStatusAndCategory : undefined}
      sections={filterSections}
    />
  );
  const filterPopover = (
    <FilterPopover
      id="project-filters"
      label="Filtre"
      anchor={filterButtonRef}
      onOpenChange={setFilterSheetOpen}
      // The search has its own field here, and stays.
      onReset={filtersSet ? resetStatusAndCategory : undefined}
      sections={filterSections}
    />
  );

  const sortFilter = (
    <ChoiceSelect
      label="Sorter prosjekter"
      value={sort}
      // Beside the longer count, or in a narrow sidebar, the order keeps its
      // icon alone, its name folding away; the menu names it.
      className={cx(
        // Beside the views, not at the edge: no overhang. Phones set it
        // in the head's type.
        isMobile ? sortChoiceFrame : sortChoiceFlush,
        "mr-0",
        sortLabel,
        // Phones: named, with the head to itself but for the place.
        isMobile
          ? cx(sortLabelShown, headChoice)
          : outsideHits > 0
            ? sortLabelFolded
            : cx(sortLabelShown, sortLabelNarrow),
      )}
      icon={sortIcon}
      triggerTooltip={isMobile ? undefined : "Sorter prosjekter"}
      triggerDot={!isMobile && sort !== defaultSort}
      onChange={setSort}
      options={sortOptions}
    />
  );
  // Desktop: the views after the sort, two icons without a frame: the one
  // shown in ink, underlined at the row's foot, the other muted.
  const densitySwitch = (
    <>
      <div className="-my-1 flex items-stretch self-stretch" role="group" aria-label="Visning">
        {densityOptions.map(({ value, label, Icon }) => (
          <button
            key={value}
            type="button"
            className={cx(
              "inline-flex w-8 items-center justify-center text-muted hover:text-ink pointer-coarse:w-11",
              "aria-pressed:text-ink aria-pressed:shadow-[inset_0_-2px_0_currentColor]",
            )}
            aria-label={label}
            aria-pressed={density === value}
            data-tooltip={label}
            data-press=""
            onClick={() => storeDensity(value)}
          >
            <Icon size={16} aria-hidden="true" />
          </button>
        ))}
      </div>
    </>
  );
  const placeFilter = (
    <PlaceSelect
      label="Sted"
      smoothWidth
      goTo
      current={place}
      menuAlign="end"
      value={place}
      onChange={choosePlace}
      triggerLabel={locating ? "Finner deg …" : place || placeFallback}
      className={placeTileClasses}
      options={placeOptions}
    />
  );

  const shown = listedProjects.length;
  // Beside the map, the place the view is on, and how many match there.
  const countPlace = listBounds && place && !searching ? place : "";
  const inPlace = useMemo(
    () =>
      countPlace
        ? searchHits.filter((project) =>
            inPlaceNamed(placesOf.get(project.id), countPlace),
          ).length
        : 0,
    [countPlace, placesOf, searchHits],
  );
  // Only while some of the place is out of view, which a press brings in.
  const showInPlace = !!countPlace && offMapProjects.length > 0;
  const inPlaceLabel = `${inPlace} i ${countPlace}`;
  const projectsWord = (count: number) =>
    count === 1 ? "prosjekt" : "prosjekter";
  // What the list holds, in words: a search's hits; what's on
  // the map, then, when the place it's on has more out of view, how many
  // there, which shows them below.
  const hitsLabel = shown === 0 ? "Ingen treff" : `${shown} treff`;
  // Tidsreise: how many there are in the year, and how many are done in it,
  // which pressed lists only those.
  const opening = useMemo(
    () => (timeTravel.on ? yearListed.filter(isOpening).length : 0),
    [timeTravel.on, yearListed],
  );
  // The year is in the row above it; the count says how many there are then.
  const yearCount = `${yearListed.length} ${projectsWord(yearListed.length)}`;
  const yearLabel = `${yearCount} i ${timeTravel.year}`;
  const listCount = searching ? (
    <span role="status" aria-label={hitsLabel}>
      {hitsLabel}
    </span>
  ) : timeTravel.on ? (
    <span className="flex min-w-0 items-center whitespace-nowrap">
      <span role="status" aria-label={yearLabel} data-year-count="">
        {yearCount}
      </span>
      {(opening > 0 || openingOnly) && (
        <>
          <span className="px-1.5" aria-hidden="true">
            ·
          </span>
          <button
            type="button"
            className={cx(
              "relative min-w-0 truncate underline-offset-3 hover:text-ink hover:underline",
              openingOnly ? "font-medium text-ink underline" : "text-muted",
              "pointer-coarse:after:absolute pointer-coarse:after:-inset-2",
            )}
            aria-pressed={openingOnly}
            aria-label={`${opening} åpner i ${timeTravel.year}`}
            data-year-opening=""
            onClick={() => timeTravel.setOpeningOnly(!openingOnly)}
          >
            {`${opening} åpner`}
          </button>
        </>
      )}
    </span>
  ) : outsideHits > 0 ? (
    <span className="flex min-w-0 items-center whitespace-nowrap">
      <span role="status" aria-label={`${shown} på kartet`}>
        {`${shown} på kartet`}
      </span>
      {showInPlace && (
        <>
          <span className="px-1.5" aria-hidden="true">
            ·
          </span>
          <button
            type="button"
            className={cx(
              "relative min-w-0 truncate text-muted underline-offset-3 hover:text-ink hover:underline",
              // Fingers get room past the line.
              "pointer-coarse:after:absolute pointer-coarse:after:-inset-2",
            )}
            aria-label={`${inPlace} ${projectsWord(inPlace)} i ${countPlace}`}
            data-in-place=""
            // Out to the whole place, so all of it is on the map.
            onClick={() => goToPlace(countPlace)}
          >
            {inPlaceLabel}
          </button>
        </>
      )}
    </span>
  ) : (
    <span role="status" aria-label={`${shown} ${projectsWord(shown)}`}>
      {`${shown} ${projectsWord(shown)}`}
    </span>
  );
  // Only a search and filters can be undone, each by its own name; an
  // empty stretch of map has no action.
  const emptyActions = [
    needle && (
      <EmptyAction key="query" onClick={() => setQuery("")}>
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
    matching.length === 0 && !savedOnly && !timeTravel.on;
  // Stable, so memoized cards skip re-rendering when the list changes.
  const openLatest = useRef(openPost);
  useLayoutEffect(() => {
    openLatest.current = openPost;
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
    downloadLatest.current = { query, status, category, bounds: searching ? null : listBounds };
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
  const saveOpenPost = useCallback(() => {
    const { id } = openPostLatest.current;
    if (id) saveLatest.current(id);
  }, []);
  // A project's full record, read ahead while a pointer rests on its card.
  const prefetchRecord = usePrefetchRecord();
  const prefetchLatest = useRef({ projects, timer: 0 });
  useLayoutEffect(() => {
    prefetchLatest.current.projects = projects;
  });
  const hoverCard = useCallback((id: string, hovering: boolean) => {
    const current = hoveredId.current;
    const next = hovering ? id : current === id ? null : current;
    hoveredId.current = next;
    mapApi.current?.highlight(next);
    const ahead = prefetchLatest.current;
    window.clearTimeout(ahead.timer);
    // Not every card a pointer sweeps over on its way.
    if (hovering)
      ahead.timer = window.setTimeout(() => {
        const project = ahead.projects.find((item) => item.id === id);
        if (project) prefetchRecord(project);
      }, 150);
  }, [prefetchRecord]);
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
  // Below what's in view, the rest of the place it's on, muted. Which side
  // a row is on travels with it through the list's motion, so it changes
  // sides in the swap, measured, not a render ahead of it: split by the
  // live set, rows changed lists before their places were read, jumping
  // and mounting anew outside the transition.
  const listItems = useMemo(
    () => [
      ...listedProjects.map((project) => ({ project, offMap: false })),
      ...offMapProjects.map((project) => ({ project, offMap: true })),
    ],
    [listedProjects, offMapProjects],
  );
  // "Ingen prosjekter her": the empty state stands in for the count.
  const nothingHere =
    !filtersChanged &&
    listItems.length === 0;
  const renderCard = ({ project, offMap }: ListRow) => (
    <ProjectCard
      key={project.id}
      project={project}
      commentCount={activity[project.id]?.comments ?? 0}
      density={density}
      saved={savedIds.has(project.id)}
      offMap={offMap}
      news={news.get(project.id)}
      onOpen={openListCard}
      onSave={saveCard}
      onHover={hoverCard}
    />
  );
  // Desktop: what collapses the sidebar, a tile at the start of its bar,
  // and what brings it back, the first cell of the corner card left in its
  // place. Both fill the same 44px square, so the toggle stays put as one
  // hands over to the other.
  const sidebarToggle = (where: "list" | "corner") => {
    const label =
      where === "corner" ? "Vis prosjektlisten" : "Skjul prosjektlisten";
    return (
      <button
        ref={where === "corner" ? cornerToggleRef : listToggleRef}
        type="button"
        className={cx(
          tileCell,
          // A cell of the column's bar, or of the corner card, the logo
          // 6px after it.
          "h-full w-[43px]",
        )}
        aria-label={label}
        data-tooltip={label}
        aria-expanded={where === "list"}
        aria-controls="project-panel"
        data-sidebar-toggle={where}
        data-press=""
        onClick={toggleCollapsed}
      >
        <span className={cellWash}>
          <SidebarIcon size={18} collapse={where === "list"} aria-hidden="true" />
        </span>
      </button>
    );
  };
  // The page's heading, unless a project or profile has its own.
  const listHeading =
    postId || profileName ? (
      <h2 className="sr-only">Prosjekter</h2>
    ) : (
      <h1 className="sr-only">Prosjekter</h1>
    );
  // Phones: the list sheet's head, stuck at its top, the grip hung in the
  // room above it: the place the list shows, the order and the filters at
  // its end. No count: the rows and the map say how many. The views are in
  // the account's drawer. Folded, the sheet is this line alone.
  const listHead = (
    <div
      className={cx(
        "relative flex h-13 shrink-0 items-end gap-x-3 px-4.5",
        drawnIcons,
      )}
      data-list-head=""
    >
      {listHeading}
      <section
        className="flex h-11 min-w-0 flex-1 items-center gap-x-1"
        aria-label="Filtrer prosjekter"
      >
        {mobilePlace}
        <div className="ml-auto flex shrink-0 items-center">
          {listItems.length > 0 && sortFilter}
          {filterButton}
        </div>
      </section>
    </div>
  );
  // Phones: the search, the bar's box over the map. Typing in it takes the
  // list to its full height, under the bar, to show what it finds; Enter
  // leaves it, keeping them, and ✕ empties it.
  const mobileSearch = (
    <div
      className={cx(
        "relative isolate flex min-w-0 flex-1 items-center gap-2.5 pl-3 text-ink",
        // Washed a step while typing, 4px in from the frame as cells are.
        "before:pointer-events-none before:absolute before:inset-1 before:-z-10 focus-within:before:bg-ink/[0.05]",
      )}
      data-search-field=""
    >
      <SearchIcon className="shrink-0" size={18} aria-hidden="true" />
      <input
        ref={searchRef}
        // 16px, so iOS doesn't zoom; the placeholder a step smaller.
        className="h-full min-w-0 flex-1 border-0 bg-transparent p-0 text-base text-ink outline-none shadow-none placeholder:truncate placeholder:text-sm placeholder:text-muted"
        id="project-search"
        enterKeyHint="search"
        autoComplete="off"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onFocus={() => setSnapPoint(1)}
        placeholder="Søk prosjekt eller sted"
        aria-label="Søk etter prosjekt eller sted"
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            searchRef.current?.blur();
          } else if (event.key === "Escape") {
            event.preventDefault();
            if (query) setQuery("");
            else searchRef.current?.blur();
          }
        }}
      />
      {query && (
        <button
          type="button"
          className={cx(tileCell, "h-full w-[42px]")}
          aria-label="Tøm søk"
          onClick={() => {
            setQuery("");
            searchRef.current?.focus({ preventScroll: true });
          }}
        >
          <span className={cellWash}>
            <CloseIcon size={18} aria-hidden="true" />
          </span>
        </button>
      )}
    </div>
  );
  // Desktop: the sidebar's bar, over the map above the list: the toggle,
  // then, at the far end, one box holding the search, the filters and the
  // place, a short faint rule between the search and the rest.
  // Marks a detached layer settled once its slide in is done. Stable but
  // for the layer leaving and coming back, so a commit doesn't unsettle it
  // (and read its animations, a full style recalc) every time.
  const projectExiting = exiting.includes("project");
  const settleLayer = useCallback(
    (element: HTMLElement | null) => {
      if (!element) return;
      delete element.dataset.settled;
      if (projectExiting) return;
      const settle = () =>
        Promise.all(element.getAnimations().map((animation) => animation.finished)).then(
          () => {
            if (!element.hasAttribute("data-exiting")) element.dataset.settled = "";
          },
          // Replaced by another (opened again on its way out): wait for that.
          () => {
            if (element.isConnected && !element.hasAttribute("data-exiting")) settle();
          },
        );
      // Opened again on its way out, it slides back from a layout effect
      // that runs after refs are set.
      queueMicrotask(settle);
    },
    [projectExiting],
  );
  // The column's first row: the toggle and the logo, then the search across
  // the rest, the filters and the place at its end, short faint rules
  // between the three.
  const sidebarBar = (
    <div
      className="flex h-[43px] shrink-0 items-stretch border-b border-ink"
      data-sidebar-bar=""
    >
      {listHeading}
      {sidebarToggle("list")}
      {brandCell}
      <section
        className={cx("flex min-w-0 flex-1 items-center pr-1", drawnIcons)}
        aria-label="Filtrer prosjekter"
      >
        {desktopSearch}
        <span aria-hidden="true" className="h-5 w-px shrink-0 bg-ink/20" />
        {filterButton}
        {placeFilter}
      </section>
    </div>
  );
  // The key to the status marks, and the status filter at a press: under
  // the count, or at the top of a phone's list.
  const statusKey = (
    <StatusKey
      value={status}
      onChange={setStatus}
      // Out to the sheet's edges, so a row too long scrolls under them.
      className={isMobile ? "-mx-4.5 px-4.5 pt-0.5" : "-mx-gutter-scroll px-gutter-scroll pt-3"}
    />
  );
  // On phones the header scrolls away with the rows.
  const projectResults = (header?: ReactNode) => (
    <section
      ref={listRef}
      data-drawer-scroll
      className={cx(
        "overflow-y-auto overscroll-contain",
        "group/list min-h-0 min-w-0 flex-1 bg-surface scroller max-md:bg-transparent",
        // Phones: what it scrolls to stops below the head stuck at its top.
        "max-md:scroll-pt-14",
      )}
      aria-label="Prosjektliste"
    >
      {header && (
        // Phones: the head stays at the sheet's top: paper, ruled off below
        // in ink, the rows passing under it.
        <div
          className="sticky top-0 z-20 border-b border-ink bg-surface"
          data-list-header=""
        >
          {header}
        </div>
      )}
      <div
        className={cx(
          // At least as tall as the list, so on desktop "Foreslå prosjekt"
          // sits at the bottom however few rows there are. On phones it
          // follows the last row, as the drawer's height keeps changing.
          "@container/list flex min-h-full flex-col pb-5 max-md:px-4.5 max-md:pt-0 max-md:pb-6 md:px-gutter-scroll",
        )}
      >
        {isMobile ? filterSheet : filterPopover}
        {/* Tidsreise: the year, right under the head, so on phones it
            stays in sight with the list folded down (see
            `timeTravelFold`). Off, it isn't there at all. */}
        {timeTravel.on && (
          <YearSlider {...timeTravel.slider} />
        )}
        {!nothingHere && isMobile && statusKey}
        {!searching && <WelcomeRow />}
        {/* Desktop: what the list holds, with the projects' order and
            layout at its end (on phones, in the sheet's head). Ruled below,
            its text centred between the rules, so the first row has a line
            above it too. Gone when "Ingen prosjekter her" says it all. */}
        {!nothingHere && !isMobile && listItems.length > 0 && (
          <div
            // In the list's own type, as written: "på kartet", not capitals.
            className={`flex min-h-11 items-center justify-between gap-x-2 border-b border-border py-1 text-ui text-ink tabular-nums ${drawnIcons}`}
            data-list-count=""
          >
            <span className="flex min-w-0 items-center">
              {listCount}
              {/* The filters set, by name, and the way to undo them. */}
              {filtersSet && (
                <>
                  <span className="min-w-0 truncate" data-list-filters="">
                    {filterNames.map((name) => (
                      <Fragment key={name}>
                        <span className="px-1.5 text-muted" aria-hidden="true">
                          ·
                        </span>
                        {name}
                      </Fragment>
                    ))}
                  </span>
                  <button
                    type="button"
                    className={cx(
                      tileCellShape,
                      "ml-0.5 size-7 text-muted hover:bg-ink/[0.05] hover:text-ink",
                    )}
                    aria-label="Nullstill filtre"
                    data-tooltip="Nullstill filtre"
                    data-press=""
                    onClick={resetStatusAndCategory}
                  >
                    <CloseIcon size={14} aria-hidden="true" />
                  </button>
                </>
              )}
            </span>
            <div className="flex shrink-0 items-center gap-1 self-stretch">
              {sortFilter}
              {densitySwitch}
            </div>
          </div>
        )}
        {/* The key to the status marks, and the status filter at a press:
            under the count, or at the top of a phone's list. */}
        {!nothingHere && !isMobile && statusKey}
        <ListRows
          items={listItems}
          scroller={listRef}
          renderCard={renderCard}
          offMapLabel={`Utenfor kartet i ${place}`}
          empty={
            // Fades in as the last rows fade out over it.
            <div className="animate-panel-fade-in">
                <EmptyState
                  level={2}
                  icon={
                    filtersChanged ? <SearchIcon size={24} /> : <LocationIcon size={24} />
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
                      icon={<AddIcon size={16} aria-hidden="true" />}
                      onClick={() => openEditorHere()}
                    >
                      {canModerate ? "Legg til prosjekt" : "Foreslå prosjekt"}
                    </EmptyAction>
                  )}
                </EmptyState>
              </div>
          }
        />
        {!nothingHere && (
          <div className="flex items-center justify-between gap-x-3 pt-3 md:mt-auto">
            {/* Pulled out by its padding, border and the plus's own inset, so
              the plus lines up with the rows' text. */}
            <button
              type="button"
              className={cx(quietAction, "-ml-3")}
              onClick={() => openEditorHere()}
            >
              <AddIcon size={16} aria-hidden="true" />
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
        )}
      </div>
    </section>
  );

  const projectPost = post && (
    // Opened before its code has loaded (it loads ahead while the page is
    // idle): its sheet, waiting.
    <Suspense
      fallback={
        <div className={isMobile ? mobileSheet : mapSheet}>
          <LoadingState className="flex-1 py-10">Henter prosjektet …</LoadingState>
        </div>
      }
    >
      <ProjectPost
        key={post.id}
        project={post}
        initialUpdateId={postTarget.updateId}
        initialCommentId={postTarget.commentId}
        initialSection={postTarget.section}
        initialEdit={postTarget.edit}
        closeOnEscape={!panelClosing && topLayer === "project"}
        onClose={closeOpenPost}
        mobile={isMobile}
        saved={savedIds.has(post.id)}
        onSave={saveOpenPost}
        onNotify={notify}
      />
    </Suspense>
  );

  const missingProject = (
    <div className="flex min-h-[250px] flex-col items-center justify-center gap-[18px] px-6 py-[55px] text-center text-muted">
      <LocationIcon size={24} />
      <h2 className="text-body font-medium text-ink">Prosjektet finnes ikke</h2>
      <button className={primaryCta} onClick={() => closePost()}>
        Tilbake til prosjektene
      </button>
    </div>
  );

  /**
   * Members suggest projects; moderators add them directly, optionally from
   * a head start. A draft in progress isn't replaced: closing it asks first.
   */
  function openEditor(draft?: Partial<Project>, view?: MapView) {
    if (editorOpen) {
      // Without a head start, the open draft just stays.
      if (!draft && !view) return;
      if (editorDirty.current?.()) editorClose.current?.();
      else setEditorSeed(({ key }) => ({ key: key + 1, draft, view }));
      return;
    }
    setEditorSeed(({ key }) => ({ key: key + 1, draft, view }));
    if (
      canModerate ||
      requireLogin("Du må være logget inn for å foreslå prosjekter.", {
        type: "suggest-project",
      })
    ) {
      rememberTrigger("editor");
      setEditorOpen(true);
    }
  }
  /** A new project starts where the map is, and in the place it shows. */
  function openEditorHere() {
    const view = mapViewRef.current;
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
    const [city] = view.zoom >= 9 ? projectPlaces("", center) : [];
    openEditor(city ? { city } : undefined, { center, zoom: view.zoom });
  }
  function openProfile(start: "profile" | "settings" = "profile") {
    rememberTrigger("account");
    setAccountStart(({ n }) => ({ view: start, n: n + 1 }));
    // Phones: settings stand on their own, at the full height only.
    if (start === "settings") setAccountSnap(1);
    else if (modal !== "profile") setAccountSnap(middleSnapPoint);
    setModal("profile");
  }
  /** The account menu opens the saved projects. */
  function showSaved() {
    if (!requireLogin("Du må være logget inn for å se lagrede prosjekter."))
      return;
    rememberTrigger("saved");
    if (postId) closePost();
    setModal(null);
    setAlertsOpen(false);
    setSavedOnly(true);
  }
  /** The account menu opens the member's alerts. */
  function showAlerts() {
    rememberTrigger("alerts");
    if (postId) closePost();
    setModal(null);
    setSavedOnly(false);
    setAlertsOpen(true);
  }
  /** Desktop: Forslag opens as a panel, on its own URL. */
  function openSuggestions(tab?: "checks") {
    setSuggestionsTab(tab);
    rememberTrigger("suggestions");
    setModal(null);
    setSavedOnly(false);
    setAlertsOpen(false);
    setSuggestionsOpen(true);
    window.history.pushState(
      { suggestionsOverlay: true },
      "",
      withSearch("/forslag"),
    );
  }
  function closeSuggestions() {
    setSuggestionsOpen(false);
    if (window.history.state?.suggestionsOverlay) stepBack();
    else window.history.replaceState({}, "", withSearch("/"));
  }
  function minimizeDrawer() {
    if (postId) closePost(false);
    setModal(null);
    setSnapPoint(compactSnapPoint);
  }

  function signedOut(everywhere = false) {
    setSignOutOpen(false);
    setModal(null);
    setSavedOnly(false);
    setAlertsOpen(false);
    if (suggestionsOpen) closeSuggestions();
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
  // Phones: a square cell of the bar's account tile, the avatar its wash.
  // Desktop: the avatar and the name, a chip at the pill's start, washed as
  // its buttons are (`cellWash`) and held so while its card is open.
  const profileButtonClass = isMobile
    ? cx(tileButton, "text-xs font-semibold")
    : cx(
        // `tileCell`, from its start.
        "group/cell relative flex h-full min-w-0 shrink-0 items-center justify-start text-xs font-semibold text-ink",
      );
  // Logging in is the account's one action signed out: filled in the
  // logo's ink, rather than outlined so it doesn't echo the filter pills.
  // The button keeps the row's 44px hit area around it.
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
        className={
          isMobile
            ? // Phones: words underlined at the bar's end, not a block
              // outweighing the search.
              "inline-flex h-full items-center px-3 text-sm font-medium text-ink underline decoration-1 underline-offset-4 pointer-coarse:group-active/login:bg-ink/[0.05]"
            : cx(
                // The logo's own tile (see `BrandMark`).
                // As tall as the tiles' washes, 4px clear of the frame; its 12px
                // sides match the room above and below its capitals.
                "inline-flex h-[34px] items-center rounded-none bg-brand px-3 font-medium text-on-brand text-body",
                "md:group-hover/login:bg-brand-strong",
              )
        }
        data-login-pill=""
      >
        {/* Centred, a 15px label's baseline sits 2.25px above the 20px
            brand's; a pixel down meets it halfway, the capitals still
            close to centred in the pill. */}
        <span className="inline-block translate-y-px whitespace-nowrap">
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
      // On desktop the alerts have a button of their own, and the
      // suggestions are in settings.
      triggerLabel={isMobile ? accountLabel(alerts, reviewed) : "Konto"}
      trigger={
        !isMobile ? (
          // Washed under the pointer as the pill's buttons are, the avatar
          // kept apart from the wash by a 2px ring of paper, so the two
          // tints never meet.
          <span className="inline-flex h-[34px] min-w-0 items-center gap-2.5 pr-2.5 pl-1 group-hover/cell:bg-ink/[0.05]">
            <ProfileAvatar
              name={user.username}
              className="size-[26px] text-xs outline-2 outline-surface"
            />
            <span className="truncate text-ui font-medium text-ink">
              {user.username}
            </span>
          </span>
        ) : (
        <span className="relative">
          <ProfileAvatar name={user.username} className="relative size-[34px] text-sm" />
          {alerts > 0 ? (
            <span className={alertsBadge} data-alerts-badge="">
              {alerts > 99 ? "99+" : alerts}
            </span>
          ) : (
            (reviewed > 0 || (canModerate && suggestions > 0)) && (
              <span className={reviewedDot} />
            )
          )}
        </span>
        )
      }
      suggestions={suggestions}
      reviewed={reviewed}
      alerts={alerts}
      onAlerts={showAlerts}
      onSuggestions={() => openSuggestions()}
      checks={checks}
      onChecks={() => openSuggestions("checks")}
      onProfile={() => openProfile()}
      onSaved={showSaved}
      onSettings={() => openProfile("settings")}
      onMemberView={switchMemberView}
      onSignOut={() => setSignOutOpen(true)}
      display={isMobile ? densityRows(density) : undefined}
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
      <UserIcon size={18} />
    </button>
  ) : !isMobile ? (
    loginButton
  ) : (
    // Signed out on phones, settings stand beside logging in in the bar's
    // account tile, as on desktop's pill: a drawer with the list's views
    // and dark mode. Signed in, the account's drawer holds them.
    <>
      <button
        type="button"
        className={tileButton}
        aria-label="Innstillinger"
        aria-haspopup="dialog"
        aria-expanded={settingsSheetOpen}
        data-press=""
        onClick={() => setSettingsSheetOpen(true)}
      >
        <SettingsIcon size={18} aria-hidden="true" />
      </button>
      {loginButton}
      {settingsSheetOpen && (
        <ActionSheet
          label="Innstillinger"
          actions={[
            ...densityRows(density),
            {
              id: "theme",
              label: "Mørk modus",
              icon: <AsleepIcon size={20} />,
              checked: dark,
              onSelect: toggleTheme,
              keepsOpen: true,
              divided: true,
            },
          ]}
          onClose={() => setSettingsSheetOpen(false)}
        />
      )}
    </>
  );
  // Desktop: the pill's buttons, icons alone at its end: what one saved,
  // one's alerts, and settings with dark mode. Signed out, settings alone.
  // Held washed while its dropdown is open, or, for Lagret, while it shows.
  // Sized as the bar's filters: a 42px cell filling the tile's height, its
  // 34px wash 4px clear of the frame.
  const pillButton = cx(
    tileCell,
    "h-full w-[42px] data-popup-open:[&>span:first-child]:bg-ink/[0.08]",
  );
  // Lagret and Varsler named beside their icons, unless the sidebar is
  // narrow: their wash takes the words in.
  const pillLabelled = cx(tileCell, "h-full min-w-[42px] data-popup-open:[&>span:first-child]:bg-ink/[0.08]");
  const alertsName = `Varsler${alerts > 0 ? ` (${alerts} ${alerts === 1 ? "nytt" : "nye"})` : ""}`;
  const pillActions = (
    // The last cell reaches over the pill's padding, so its wash stands 4px
    // from the frame, as the filters' place's does.
    <div className={cx("-mr-1 flex items-stretch", drawnIcons)} data-pill-actions="">
      {user && (
        <>
          {/* Shown, it's held washed with its icon filled, and a second
              press leaves it. */}
          <button
            type="button"
            className={pillLabelled}
            aria-label="Lagret"
            aria-pressed={savedOnly}
            data-tooltip={savedOnly ? "Lukk lagrede" : "Lagret"}
            data-press=""
            onClick={() => (savedOnly ? setSavedOnly(false) : showSaved())}
          >
            <span className={cx(labelWash, savedOnly && "bg-ink/[0.08]")}>
              {savedOnly ? (
                <BookmarkFilledIcon size={18} aria-hidden="true" />
              ) : (
                <BookmarkIcon size={18} aria-hidden="true" />
              )}
              <span className="narrow:hidden" data-tooltip-label="">Lagret</span>
            </span>
          </button>
          <AlertsPopover
            triggerClassName={pillLabelled}
            triggerLabel={alertsName}
            trigger={
              <span className={labelWash}>
                <span className="relative flex">
                  <NotificationIcon size={18} aria-hidden="true" />
                  {/* New ones mark the bell, as a set filter marks its
                      button; the inbox's head counts them. */}
                  {alerts > 0 && (
                    <span
                      aria-hidden="true"
                      className="absolute -top-1 -right-1 box-content size-2 border-[1.5px] border-surface bg-accent"
                      data-alerts-badge=""
                    />
                  )}
                </span>
                <span className="narrow:hidden" data-tooltip-label="">Varsler</span>
              </span>
            }
            onOpen={(id, target) => openPost(id, target)}
            onHover={hoverCard}
          />
        </>
      )}
      {user ? (
      <SettingsMenu
        triggerClassName={pillButton}
        // Marked as the avatar is on phones: suggestions reviewed, or
        // waiting for a moderator.
        triggerLabel={`Innstillinger${reviewed > 0 ? ` (${reviewed} behandlet)` : ""}`}
        trigger={
          <span className={cx(cellWash, "relative")}>
            <SettingsIcon size={18} aria-hidden="true" />
            {user?.username &&
              (reviewed > 0 || (canModerate && suggestions > 0)) && (
                <span className={cx(reviewedMark, "top-1 right-1")} data-settings-dot="" />
              )}
          </span>
        }
        onSettings={user ? () => openProfile("settings") : undefined}
        account={
          user?.username
            ? {
                suggestions,
                reviewed,
                onSuggestions: () => openSuggestions(),
                checks,
                onChecks: () => openSuggestions("checks"),
                onMemberView: switchMemberView,
              }
            : undefined
        }
      />
      ) : (
        // Signed out, settings would hold dark mode alone: it's a switch
        // of its own instead.
        <button
          type="button"
          className={pillButton}
          aria-label="Mørk modus"
          aria-pressed={dark}
          data-tooltip="Mørk modus"
          data-press=""
          data-theme-toggle=""
          onClick={toggleTheme}
        >
          <span className={cellWash}>
            {dark ? (
              <SunIcon size={18} aria-hidden="true" />
            ) : (
              <AsleepIcon size={18} aria-hidden="true" />
            )}
          </span>
        </button>
      )}
    </div>
  );
  /** What closes each panel: its close button, Escape, or a swipe down. */
  function closeLayer(layer: Layer) {
    if (layer === "project") return closePost();
    if (layer === "profile") return closeProfile();
    if (layer === "account") return setModal(null);
    if (layer === "saved") return setSavedOnly(false);
    if (layer === "alerts") return setAlertsOpen(false);
    if (layer === "transit") return transit.close();
    if (layer === "editor")
      return editorClose.current ? editorClose.current() : setEditorOpen(false);
    closeSuggestions();
  }
  const layerTitles: Record<Layer, string> = {
    project: post?.title || "Prosjektet finnes ikke",
    profile: `Profilen til ${panelProfileName ?? ""}`,
    account: accountStart.view === "settings" ? "Innstillinger" : "Din profil",
    saved: "Lagret",
    alerts: "Varsler",
    transit:
      panelPick?.kind === "section"
        ? `Strekningen ${panelPick.ends.map((end) => end.name).join(" – ")}`
        : `Avganger fra ${panelPick?.name ?? ""}`,
    suggestions: "Forslag",
    editor: canModerate ? "Nytt prosjekt" : "Foreslå prosjekt",
  };
  /**
   * A panel's content, written once: a sidebar layer in its current mode on
   * desktop, a drawer on phones.
   */
  function layerContent(layer: Layer) {
    if (layer === "project") return projectPost || missingProject;
    const frame = {
      mobile: isMobile,
      name: layer,
      active: topLayer === layer,
      onClose: () => closeLayer(layer),
    };
    switch (layer) {
      case "profile":
        return (
          <Panel {...frame} closeLabel="Lukk profil" titled>
            <ProfileOverlay
              key={panelProfileName}
              username={panelProfileName!}
              onOpenComment={openFromProfile}
            />
          </Panel>
        );
      case "account":
        return (
          <Panel {...frame} titled>
            <AccountPanel
              key={accountStart.n}
              initialView={accountStart.view}
              onSignedOut={() => signedOut()}
            />
          </Panel>
        );
      case "saved":
        return (
          <Panel {...frame} titled>
            <SavedProjects
              projects={savedProjects}
              activity={activity}
              density={density}
              news={news}
              onOpen={openCard}
              onSave={saveCard}
              onHover={hoverCard}
            />
          </Panel>
        );
      case "alerts":
        return (
          <Panel {...frame} titled>
            <AlertList
              onOpen={(id, target) => openPost(id, target)}
              onHover={hoverCard}
            />
          </Panel>
        );
      case "transit":
        return (
          panelPick && (
            <Panel
              {...frame}
              closeLabel={panelPick.kind === "section" ? "Lukk strekning" : "Lukk avganger"}
              titled
            >
              {panelPick.kind === "section" ? (
                <TransitSectionPanel
                  // A new stretch reads afresh.
                  key={panelPick.id}
                  section={panelPick}
                  lines={transit.lines}
                  onHighlight={transit.setHighlight}
                />
              ) : (
                <TransitPanel
                  // A new station starts a new board.
                  key={panelPick.id}
                  station={panelPick}
                  lines={transit.lines}
                  view={transit.view}
                  onView={transit.setView}
                  onHighlight={transit.setHighlight}
                />
              )}
            </Panel>
          )
        );
      case "editor":
        return (
          <Panel {...frame} titled>
            {canModerate ? (
              <ProjectEditor
                key={editorSeed.key}
                initial={editorSeed.draft}
                view={editorSeed.view}
                closeRef={editorClose}
                dirtyRef={editorDirty}
                onClose={() => setEditorOpen(false)}
                onSave={async (project) => {
                  // With the programme it's in, or a programme's sections.
                  await mutate({
                    action: "project",
                    project,
                    create: true,
                    membership: true,
                  });
                  setQuery("");
                  setStatus(defaultStatus);
                  setCategory([]);
                  setSavedOnly(false);
                  setEditorOpen(false);
                  notify("Prosjektet er lagt til");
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
                onClose={() => setEditorOpen(false)}
                onSave={async (project) => {
                  await suggest({ kind: "project", project });
                  setEditorOpen(false);
                  notify("Forslaget er sendt");
                }}
              />
            )}
          </Panel>
        );
      case "suggestions":
        return (
          <Panel {...frame} titled>
            <SuggestionList
              // A moderator viewing the app as a member sees a member's list.
              key={canModerate ? `queue-${suggestionsTab}` : "mine"}
              embedded
              moderator={canModerate}
              initialTab={suggestionsTab}
              onOpenProject={(id) => openPost(id)}
              onEditProject={(id) => openPost(id, { edit: true })}
              onClose={() => closeSuggestions()}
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
        covered={liveLayers.length > 0}
        aria-hidden={liveLayers.length > 0 || undefined}
      >
        {projectResults(listHead)}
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
    if (layer === "transit")
      return {
        points: projectSnapPoints,
        point: transitSnap,
        onChange: setTransitSnap,
      };
    if (layer === "profile")
      return {
        points: projectSnapPoints,
        point: profileSnap,
        onChange: setProfileSnap,
      };
    if (layer === "account")
      return accountStart.view === "settings"
        ? undefined
        : {
            points: projectSnapPoints,
            point: accountSnap,
            onChange: setAccountSnap,
          };
    if (layer !== "project" || postSnap?.id !== panelPostId) return undefined;
    return {
      points: isFolded(postSnap.point)
        ? [postSnap.point, ...projectSnapPoints]
        : projectSnapPoints,
      point: postSnap.point,
      onChange: movePost,
      folded: isFolded(postSnap.point),
    };
  }
  const panelDrawers =
    isMobile &&
    mobileLayers.map((layer, index) => (
      <PanelDrawer
        key={layer === "project" ? `project-${panelPostId}` : layer}
        name={layer}
        title={layerTitles[layer]}
        index={index}
        open={liveLayers.includes(layer) || held.includes(layer)}
        active={layer === topLayer}
        onDismiss={() => {
          if (liveLayers.includes(layer)) closeLayer(layer);
        }}
        onOpened={() => {
          if (layer === topLayer && held.length) setHeld([]);
          if (layer !== "project" || !raiseBehindPost.current) return;
          raiseBehindPost.current = false;
          setSnapInstantly(true);
          setSnapPoint(middleSnapPoint);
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
        // Resting over the map, a project or a station carries the map
        // controls.
        edge={
          layer === "project" && postSnap?.id === panelPostId ? (
            <div
              ref={postControlsSlotNode}
              data-map-controls-slot=""
              className={controlsSlotClasses}
            />
          ) : layer === "transit" ? (
            <div
              ref={stationControlsSlotNode}
              data-map-controls-slot=""
              className={controlsSlotClasses}
            />
          ) : undefined
        }
        onMotion={
          layer === "project" && postSnap?.id === panelPostId
            ? followPostDrawer
            : layer === "transit"
              ? followStationDrawer
              : undefined
        }
        snap={layerSnap(layer)}
        // A project's header stands apart from its sheet, as on desktop.
        detached={layer === "project" && Boolean(projectPost)}
      >
        {layerContent(layer)}
      </PanelDrawer>
    ));

  return (
    <DrawSurfaceContext value={isMobile ? null : drawSurface}>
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
      >
        {!isMobile && (
          // The sidebar floats over the map, which runs on under it: a sheet
          // framed in ink, as far in from the window's top as from its side,
          // the account's pill below it. What lies between lets the map be.
          <aside
            ref={panelRef}
            id="project-panel"
            className="pointer-events-none absolute inset-y-4.5 left-4.5 z-10 flex w-(--sidebar-width) flex-col"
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
          >
            {sidebarMode === "collapsed" && (
              // Collapsed, the toggle and the logo stand on a card in the
              // corner, framed as the bar's tiles are, the toggle filling the
              // square its tile did. Panels cover it.
              <div
                className={cx(
                  mapTile,
                  "pointer-events-auto absolute top-0 left-0 z-30 flex h-11 items-center pr-4",
                  // Its logo 6px in, from the toggle or the frame.
                  osmFocus ? "pl-1.5" : "gap-1.5",
                )}
                inert={liveLayers.length > 0}
                aria-hidden={liveLayers.length > 0 || undefined}
                data-sidebar-tab=""
              >
                {!osmFocus && sidebarToggle("corner")}
                <div className="flex" data-explorer-brand="">
                  {brand}
                </div>
              </div>
            )}
            <div className="relative min-h-0 flex-1" data-sidebar-sheet="">
              {/* The base layer: stays mounted under panels, so it keeps its scroll. */}
              <CoveredLayer
                className={cx(
                  // The container `narrow:` measures (see globals.css).
                  "@container/sidebar pointer-events-auto absolute inset-0 flex flex-col",
                  // One sheet with the account's bar below it: framed in
                  // ink, the bar ruled off inside, one ring of paper round
                  // the whole column (`columnTop`).
                  "border border-ink bg-surface",
                  columnTop,
                  explorerHidden && "invisible",
                )}
                data-explorer-layer=""
                // Live again as soon as a panel starts sliding away, so focus
                // can return to the card it was opened from.
                covered={sidebarMode === "collapsed" || liveLayers.length > 0}
                aria-hidden={liveLayers.length > 0 || undefined}
              >
                {sidebarBar}
                <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
                  {projectResults()}
                </div>
              </CoveredLayer>
              {layers.map((layer, index) => (
                // Panels cover the list, sheets of their own laid on it, and
                // slide in from the left.
                <div
                  key={layer === "project" ? `project-${panelPostId}` : layer}
                  className={cx(
                    // A project frames its own header's tiles and its sheet
                    // (`mapSheet`, placed over the list).
                    !(layer === "project" && projectPost) &&
                      cx(mapTile, "min-h-0 flex-1 overflow-hidden"),
                    "pointer-events-auto absolute inset-0 flex animate-panel-in flex-col",
                    // Its foot meets the account's bar. A project's ring
                    // goes round its header's tiles and its sheet apart,
                    // so the map shows between them.
                    sidebarMode === "normal" &&
                      (layer === "project" && projectPost ? detachedRing : columnTop),
                  )}
                  style={{ zIndex: 40 + index }}
                  data-sidebar-layer={layer}
                  data-project-layer={layer === "project" ? "" : undefined}
                  // A project's header stands apart from its sheet, the map
                  // showing between them: once it has slid in, what it
                  // covers hides (see globals.css), back as it leaves.
                  data-detached={(layer === "project" && projectPost) || undefined}
                  ref={layer === "project" && projectPost ? settleLayer : undefined}
                  data-exiting={exiting.includes(layer) || undefined}
                  inert={layer !== topLayer}
                >
                  {layerContent(layer)}
                </div>
              ))}
            </div>
            {sidebarMode === "normal" && (
              // The account, on a pill of its own under the list, framed as
              // it is: the avatar (or logging in) at its start, its buttons
              // at its end, each 11px in from the frame as from its top and
              // bottom. Panels leave it be.
              <div
                className={cx(
                  // The column's foot, framed whole and laid 1px up over the
                  // sheet's bottom rule, so the rule between them and the
                  // column's sides run on unbroken at any scale; the ring
                  // goes on round it.
                  "@container/sidebar pointer-events-auto relative -mt-px flex h-11 shrink-0 items-stretch justify-between gap-2 border border-ink bg-surface px-1",
                  "shadow-popover [clip-path:inset(0_-3px_-3px_-3px)]",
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
            {!modeFrom &&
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
          className="relative isolate flex min-h-0 min-w-0 flex-1 overflow-hidden bg-surface"
          aria-label="Utforsk prosjekter"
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
                sidebar, ruled off from the map it lies on. */}
            <div
              ref={setDrawSurface}
              className="absolute inset-y-0 right-0 z-[700] border-l border-ink empty:hidden"
              style={
                {
                  left: isMobile ? 0 : `calc(${sidebarCoverCss()} + ${sidebarInset}px)`,
                  // The drawing map starts in sight at its own edge.
                  "--map-start": "0px",
                } as CSSProperties
              }
              data-draw-surface=""
            />
            <ProjectMap
              projects={
                osm.on && osm.hideProjects ? noProjects : shownMapProjects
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
              controlsContainer={
                isMobile
                  ? postOverMap
                    ? postControlsSlot
                    : stationOverMap
                      ? stationControlsSlot
                      : controlsSlot
                  : undefined
              }
              selectedId={selectedId}
              selectedGroup={openSections}
              onSelect={(id) => (id ? openPost(id, {}, true) : onMapTap())}
              osm={osm.layer}
              transit={transit.layer}
              onContextMenu={isMobile ? undefined : setMapMenu}
              legend={legendShown}
              legendUncertain={timeTravel.on}
              // The sidebar, a panel or the corner card lies over the map's
              // top-left corner.
              legendOffset={
                isMobile
                  ? // Under the bar.
                    { top: 52 }
                  : sidebarMode === "collapsed" && liveLayers.length === 0
                    ? // 18px under the corner card.
                      { top: 62 }
                    : { left: sidebarCoverCss() }
              }
              overlays={mapOverlays}
            />
            {/* Phones: the bar, tiles over the map's top as the desktop
                sidebar's are: the search, then the account. The list's
                sheet stops under it at full height; a panel takes its
                place, as it does on desktop. */}
            {isMobile && liveLayers.length === 0 && (
              <div
                // One tile: the search, a short faint rule, the account.
                className={cx(
                  mapTile,
                  "absolute inset-x-2 top-[calc(8px+env(safe-area-inset-top))] z-[650] flex h-11 items-stretch",
                )}
                data-map-bar=""
              >
                <div
                  role="search"
                  className={cx("flex min-w-0 flex-1 items-stretch", drawnIcons)}
                >
                  {mobileSearch}
                </div>
                <span aria-hidden="true" className="h-5 w-px shrink-0 self-center bg-ink/20" />
                <div
                  // Signed out, logging in ends it.
                  className="flex shrink-0 items-stretch"
                  data-account-tile=""
                >
                  {profileButton}
                </div>
              </div>
            )}
            <MapContextMenu
              at={mapMenu}
              canModerate={canModerate}
              onClose={() => setMapMenu(null)}
              onCreate={() => {
                if (!mapMenu) return;
                const { point, zoom } = mapMenu;
                const [place] = projectPlaces("", point);
                openEditor(place ? { city: place } : undefined, {
                  center: point,
                  // Close enough to draw at, or as close as it already was.
                  zoom: Math.min(Math.max(Math.round(zoom), 16), 18),
                });
              }}
            />
            {timeTravel.on && !isMobile && sidebarMode === "collapsed" && (
              // The sidebar collapsed, Tidsreise stands on its own over the
              // map, as the bar for new roads and railways does (under it
              // while that's on), clear of the corner card and of a panel.
              <div
                className={cx(
                  "absolute z-[660] -translate-x-1/2 animate-backdrop-in rounded-xl border border-ink bg-surface pr-2 pl-3.5 shadow-popover",
                  osm.on ? "bottom-8" : "top-3",
                )}
                style={
                  liveLayers.length > 0
                    ? {
                        left: `calc(50% + ${sidebarCoverCss()} / 2)`,
                        width: `min(520px, calc(100% - ${sidebarCoverCss()} - 48px))`,
                      }
                    : { left: "50%", width: "min(520px, calc(100% - 400px))" }
                }
                data-year-slider-float=""
              >
                <YearSlider floating {...timeTravel.slider} />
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
        <SheetLayer>
          <Drawer
            open
            modal={false}
            disablePointerDismissal
            snapPoints={
              timeTravel.on ? timeTravelSnapPoints : drawerSnapPoints
            }
            snapToSequentialPoints
            snapPoint={
              timeTravel.on && snapPoint === compactSnapPoint
                ? timeTravelFold
                : snapPoint
            }
            onSnapPointChange={(point, details) => {
              // Reject dismissal before Base UI restores the previous snap point.
              // The navigation drawer always settles at its compact height.
              if (point === null) {
                details.cancel();
                minimizeDrawer();
                return;
              }
              if (point === compactSnapPoint || point === timeTravelFold) {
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
                (liveLayers.length || document.querySelector("dialog[open]"))
              )
                return;
              minimizeDrawer();
            }}
          >
            <DrawerVirtualKeyboardProvider>
              <DrawerContent
                ref={drawerContentRef}
                restOffset
                floating={snapPoint !== 1}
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
                          className="pointer-events-auto absolute bottom-[19px] left-1/2 flex h-9 max-w-[calc(100%-7rem)] -translate-x-1/2 animate-panel-fade-in items-center gap-2 rounded-xl border border-ink bg-surface px-3.5 text-ui font-medium whitespace-nowrap text-ink shadow-popover hover:bg-surface-muted active:bg-surface-muted"
                          onClick={resetFilters}
                        >
                          <SearchIcon
                            size={16}
                            className="shrink-0 text-muted"
                            aria-hidden="true"
                          />
                          <span className="truncate">
                            Ingen treff med filtrene
                          </span>
                          <CloseIcon
                            size={14}
                            className="-mr-1 shrink-0 text-muted"
                            aria-hidden="true"
                          />
                        </button>
                      </div>
                    )}
                    {/* For the list's own rows. It stays while a panel is over
                    it, so it is already there as a closing panel leaves. */}
                    <ScrollFade
                      shown={snapPoint === middleSnapPoint}
                      ruled={snapPoint !== 1}
                    />
                  </>
                }
                data-explorer-drawer=""
                data-panel-open={liveLayers.length > 0 || undefined}
                data-map-covered={liveLayers.length > 0 || undefined}
                motion={snapInstantly ? "instant" : meetQuickly ? "quick" : undefined}
                className={cx(
                  explorerDrawerClasses,
                  visibleBottomClasses,
                  // Let Base UI swipe the drawer before its content starts scrolling,
                  // unless the content is scrolled already (`useScrolledMark`).
                  snapPoint !== 1 &&
                    "[&_[data-drawer-scroll]:not([data-scrolled])]:overflow-y-hidden",
                )}
                contentClassName={cx(mobileDrawerInnerClasses, unselectable)}
                initialFocus={false}
                finalFocus={false}
                onWheel={(event) => {
                  if (
                    snapPoint === 1 ||
                    event.ctrlKey ||
                    event.deltaY <= 4 ||
                    Math.abs(event.deltaX) > Math.abs(event.deltaY) ||
                    (event.target instanceof Element &&
                      event.target.closest("[popover], dialog"))
                  ) {
                    return;
                  }

                  setSnapPoint(1);
                }}
                handle={
                  <div className={gripStrip}>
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
                      onClick={() =>
                        snapPoint === 1 ? minimizeDrawer() : setSnapPoint(1)
                      }
                    >
                      <DrawerGrip />
                    </button>
                  </div>
                }
              >
                <DrawerTitle className="sr-only">
                  Utforsk prosjekter
                </DrawerTitle>
                <DrawerDescription className="sr-only">
                  Dra eller trykk på håndtaket for å endre høyden. Utforsk
                  kart, prosjekter og dem du har lagret.
                </DrawerDescription>
                {drawerBody}
              </DrawerContent>
            </DrawerVirtualKeyboardProvider>
          </Drawer>
          {panelDrawers}
        </SheetLayer>
      )}
    </DrawSurfaceContext>
  );
});
