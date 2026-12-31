export type Status = "proposed" | "planned" | "construction" | "completed";
// Categories live in their own module; see there for adding or changing one.
export * from "./categories";
import type { Category } from "./categories";
import { monthNames, osloDay } from "./consultations";
import type { CheckSilence } from "./project-checks";
import type { MapDrawing } from "./map-drawing/model";
import type { CrossSection } from "./street";
import { insidePolygon } from "./geometry";
export type Point = [number, number];
export type ProjectImage = {
  src: string;
  alt?: string;
} & PhotoCredit;
/**
 * Where a photo is from, each part optional: who took or published it, when,
 * and the page it was found on.
 */
export type PhotoCredit = {
  /** A name: a photographer, an agency, a member (`@username`). */
  credit?: string;
  /** When it was taken or published: `2024`, `2024-03` or `2024-03-12`. */
  date?: string;
  /** The page it's from, https. */
  source?: string;
};
export const photoCreditKeys = ["credit", "date", "source"] as const;
/** Its credit alone, without empty parts; undefined when it has none. */
export function photoCredit(photo: PhotoCredit): PhotoCredit | undefined {
  const credit: PhotoCredit = {};
  for (const key of photoCreditKeys) {
    const value = photo[key]?.trim();
    if (value) credit[key] = value;
  }
  return Object.keys(credit).length ? credit : undefined;
}
/**
 * Something that happened on a project's way, or will: a plan approved, say.
 * Every one is a point on the project's timeline, by its date. Told in full
 * (a body, perhaps photos and a source) it's a post: what Oppdateringer
 * calls an update, written by a moderator or from a member's tip.
 */
export type ProjectUpdate = {
  id: string;
  title: string;
  /**
   * What happened, in full. A post always has it; an event, dated by a year
   * or a month, may have it too, told in Oppdateringer while the timeline
   * names it.
   */
  body?: string;
  /**
   * A post's is the moment it was published; an event's, a year or a month
   * (`2027`, `2027-03`) like the phases' dates.
   */
  date: string;
  images?: ProjectImage[];
  origin?: boolean;
  /** Where what it says is from. */
  sourceUrl?: string;
  /** Username of the member whose tip this was. Added on read, never stored. */
  via?: string;
  /**
   * Set when it's a public consultation (høring): its date is when it
   * opened, its source where to read and answer. See `lib/consultations.ts`.
   */
  consultation?: {
    /** Høringsfrist, the last day to answer: `2027-01-15`. */
    deadline: string;
    /** Who is consulting: the municipality, say. */
    by?: string;
  };
};
/**
 * One step on a project's way: a phase it went into, or is to go into,
 * when, and where that's from. A project's timeline is a list of them, in
 * order; a phase may come more than once (see `lib/timeline.ts`).
 */
export type PhaseStep = {
  /**
   * Its own, kept through edits: what "Nå", the editor and Oppdateringer
   * know it by. Unique within its timeline; new ones are `s-` and eight hex
   * digits, those read from the old form their phase's name.
   */
  id: string;
  phase: Status;
  /**
   * When it began, or for Ferdig when it was or is to be done: a year or a
   * month (`2024`, `2024-03`). None while it isn't known.
   */
  date?: string;
  /** The page that dates it, https. */
  source?: string;
  /**
   * Set aside: a proposal no one takes further for now, "Lagt på is". Only
   * a Foreslått step; the project steps back on the map while it's in one.
   */
  shelved?: true;
  /** Where the project is now. Exactly one step has it. */
  now?: true;
};
/** The facts a source can be given for, each with the key that holds it. */
export const factSourceKeys = {
  budget: "budgetSource",
  developer: "developerSource",
  plans: "plansSource",
} as const;
export type FactKey = keyof typeof factSourceKeys;
/**
 * An earlier figure, entered by hand: what a budget or a completion year was
 * said to be, when (a year or a month, `2019`, `2019-03`) and where.
 */
export type Estimate<T> = { value: T; date: string; source: string };
/**
 * A figure as the project's history recorded it: the value it was changed to
 * on Planfri, when, and the member whose correction did it, if any. Added on
 * read from its revisions, never stored.
 */
export type RecordedFigure<T> = { value: T; at: string; via?: string };
export type Recorded = {
  budget: RecordedFigure<number>[];
  year: RecordedFigure<string>[];
};
export type Project = {
  id: string;
  title: string;
  district: string;
  city: string;
  /** Main categories, each optionally with subcategories; see categoryTree. */
  categories: Category[];
  /**
   * The phase it's in now: its timeline's `now` step's. Read off the
   * timeline and kept with it (see `withTimeline`), so the list, the map,
   * the filters and the exports read it at once; never set on its own.
   */
  status: Status;
  /**
   * A proposal set aside ("Lagt på is"): its `now` step is a shelved one.
   * It reads as Foreslått everywhere and only steps further back on the
   * map. Read off the timeline, as `status` is.
   */
  shelved?: boolean;
  /** Cover photo; empty when the project has none. */
  image: string;
  /** Further photos added with the project, after the cover. */
  images?: ProjectImage[];
  /** The cover's credit, as `PhotoCredit` has it for the others. */
  imageCredit?: string;
  imageDate?: string;
  imageSource?: string;
  description: string;
  /** The page the description is from. */
  descriptionSource?: string;
  website?: string;
  example?: boolean;
  center: Point;
  geometry: Point[];
  geometryType: "area" | "line";
  /**
   * When it's done, or due: the year of its Ferdig step, the one it's in
   * or the next ahead. Foreslått projects have none. Read off the
   * timeline, as `status` is.
   */
  year: string;
  /**
   * Its way, in order: the phases it has been through, the one it's in
   * (`now`) and those ahead, each when it began. Never empty. A phase left
   * out is one it never had (never a proposal, no planning of its own); one
   * that comes again is a step back or a fresh start (planned, then set
   * aside, then taken up again). See `lib/timeline.ts`.
   */
  timeline: PhaseStep[];
  /**
   * Where its timeline stands now, when set by hand: an event or post's id, or
   * `phase` for the start of the step it's in. Unset, it's the latest
   * event that has happened in that step or after, else the step.
   */
  nowAt?: string;
  updated: string;
  /** Set by the server when a moderator adds the project. */
  created?: string;
  comments: number;
  developer: string;
  /** What it's budgeted to cost, in whole kroner; unset when not known. */
  budget?: number;
  /**
   * Where its facts are from, each an https page, as `descriptionSource` is
   * for its description: its budget, who builds it, the plans that fund it.
   * Its phases' dates carry their own (`PhaseStep.source`).
   */
  budgetSource?: string;
  developerSource?: string;
  plansSource?: string;
  /**
   * The plans that fund or start it, by name: a period of Nasjonal
   * transportplan ("NTP 2025–2036"), a concept study ("KVU Oslonavet"), a
   * regional plan. Each has a page of its own; see `lib/plans.ts`.
   */
  plans?: string[];
  /** Earlier budgets, entered by hand: most drift predates Planfri. */
  budgetEstimates?: Estimate<number>[];
  /** Earlier completion years (`2025`), entered by hand. */
  yearEstimates?: Estimate<string>[];
  /**
   * A street's cross-sections: how it lies today and as planned, cut where
   * it changes along its way. See `lib/street.ts`.
   */
  crossSections?: CrossSection[];
  /** Its roads as they'll lie, each a line of its own on the map. See `lib/map-drawing/model.ts`. */
  mapDrawing?: MapDrawing;
  /**
   * The budgets and years its revisions recorded, where one changed. Added
   * on read, never stored.
   */
  recorded?: Recorded;
  /** Its events and posts, in no particular order. */
  updates: ProjectUpdate[];
  /**
   * A programme: a whole made of sections, such as InterCity on
   * Vestfoldbanen. It has no drawing of its own; see `app/lib/programmes.ts`.
   */
  programme?: boolean;
  /**
   * The programme this project is a section of. Read off the programme's
   * `sections`, never stored; set in a draft, saving moves it there.
   */
  partOf?: string;
  /** Projects it hangs together with, shown on both sides. */
  related?: string[];
  /**
   * A programme's sections, in order (along the route, say): which projects
   * are its sections is stored here and nowhere else.
   */
  sections?: string[];
  /**
   * Usernames of members whose approved suggestions created or corrected
   * the project. Added on read from approved suggestions, never stored.
   */
  contributors?: string[];
  /**
   * When someone last looked its facts over and found them right (a moment),
   * and the questions of its page a moderator has settled. Added on read
   * from Ettersyn's "Godkjenn", never stored with it.
   */
  looked?: { at?: string; settled?: CheckSilence[] };
  /**
   * Its page's address after `/prosjekt/`, from its title. Set by the
   * server, kept in a column of its own and added on read; none on a
   * project not yet saved. See `lib/db/slugs.ts`.
   */
  slug?: string;
};
/**
 * An update as the explorer's list holds it: what's told in full, and
 * where it's from, load with the project (see `ListProject`). `told` marks
 * one that has a body.
 */
export type ListUpdate = Omit<ProjectUpdate, "body" | "sourceUrl"> & {
  told?: true;
};
/**
 * What a project's own page reads, below its first lines, and the list,
 * the map and the filters don't.
 */
export const recordOnly = ["description", "descriptionSource", "crossSections", "mapDrawing", "looked"] as const;
/** A step as the list carries it: where its date is from is the record's. */
export type ListStep = Omit<PhaseStep, "source">;
/**
 * A project as every explorer page and poll carries it: what the list, the
 * map, the filters and the sorts read, its description cut to the lede a
 * card shows. A project's full record loads as it opens (see
 * `lib/list-project.ts`). A `Project` is one too.
 */
export type ListProject = Omit<
  Project,
  (typeof recordOnly)[number] | "updates" | "timeline"
> & {
  timeline: ListStep[];
  /** The description's first paragraph, cut short: a card shows two lines. */
  lede?: string;
  /** Names the record it was cut from; see `lib/list-project.ts`. */
  rev?: string;
  /** Its developer's logo, where Planfri has one: an upload's address. */
  developerLogo?: string;
  updates: ListUpdate[];
  /** As a page's list first has it, its shape rough and more to come (`withRest` in `lib/project-wire.ts`). */
  partial?: true;
};
export type Comment = {
  id: string;
  projectId: string;
  /**
   * The update a thread was started under, on its first comment: the thread
   * lives in that update's comments. Without it, in the project's own.
   */
  updateId?: string;
  author: string;
  text: string;
  date: string;
  votes: number;
  parentId?: string;
  /** Deleted by its author after others replied: kept, without author or text. */
  deleted?: boolean;
};
/** Empty, or an old category tile: the project has no photo of its own. */
export function hasPhoto(project: Pick<Project, "image">) {
  return (
    Boolean(project.image) && !project.image.startsWith("/images/kategori-")
  );
}
function isOriginUpdate(update: ListUpdate, projectId: string) {
  return update.origin === true || update.id === `${projectId}-origin`;
}
/**
 * News told in full and dated by the moment it was published, rather than
 * an event on the timeline dated by its year or month (as stored, `2019-03`,
 * or typed, `3.2019`), which may be told in full too.
 */
export const isPost = (update: ListUpdate | ProjectUpdate) =>
  Boolean(("told" in update && update.told) || ("body" in update && update.body)) &&
  !update.consultation &&
  /^\d{4}-\d{2}-\d{2}/.test(update.date);
/**
 * Every event on the project's timeline, posts included, oldest first;
 * historical "Om prosjektet" entries excluded.
 */
export function projectEvents<P extends ListProject>(project: P): P["updates"] {
  return project.updates
    .filter((update) => !isOriginUpdate(update, project.id))
    .sort((a, b) => dateTime(a.date) - dateTime(b.date));
}
/** The project's posts, newest first: its news, as cards and unread marks count it. */
export function projectPosts<P extends ListProject>(project: P): P["updates"] {
  return projectEvents(project).filter(isPost).reverse();
}
/**
 * The project's updates with its events, those only named on the timeline,
 * replaced by those among `updates`. Its posts stay as they are: editing
 * the timeline never changes one, and one published meanwhile is kept.
 */
export function withEvents(
  project: Pick<Project, "updates">,
  updates: ProjectUpdate[],
): ProjectUpdate[] {
  return [
    ...project.updates.filter(isPost),
    ...updates.filter((update) => !isPost(update)),
  ];
}
/** The cover as a photo, with its credit; none when the project has no photo. */
function coverPhoto(project: ListProject): ProjectImage[] {
  if (!hasPhoto(project)) return [];
  return [
    {
      src: project.image,
      alt: project.title,
      ...photoCredit({
        credit: project.imageCredit,
        date: project.imageDate,
        source: project.imageSource,
      }),
    },
  ];
}
/** The project's own photos first, then every distinct photo from its updates. */
export function projectPhotos(project: ListProject): ProjectImage[] {
  const photos = coverPhoto(project);
  const more = [
    ...(project.images ?? []),
    ...projectPosts(project).flatMap((update) => update.images ?? []),
  ];
  for (const image of more)
    if (!photos.some((photo) => photo.src === image.src)) photos.push(image);
  return photos;
}
/** The project's own photos, cover first; update photos are left out. */
export function ownPhotos(project: ListProject): ProjectImage[] {
  return [...coverPhoto(project), ...(project.images ?? [])];
}
/**
 * The project's photos as `photos` has them, in order: the first is the
 * cover, its credit in the cover's fields.
 */
export function withPhotos(
  project: Project,
  photos: ProjectImage[],
): Pick<
  Project,
  "image" | "images" | "imageCredit" | "imageDate" | "imageSource"
> {
  const [cover, ...more] = photos;
  const credit = cover && photoCredit(cover);
  const images = more.map(({ src, alt, ...rest }) => ({
    src,
    ...(alt && { alt }),
    ...photoCredit(rest),
  }));
  return {
    // A project without photos keeps its old category tile, if it had one.
    image: cover?.src ?? (hasPhoto(project) ? "" : project.image),
    images: images.length ? images : undefined,
    imageCredit: credit?.credit,
    imageDate: credit?.date,
    imageSource: credit?.source,
  };
}
/**
 * The cover and further photos for `srcs` in order, reusing what `project`
 * already knows about each photo. New ones get `credit`.
 */
export function arrangePhotos(project: Project, srcs: string[], credit?: string) {
  const known = new Map(projectPhotos(project).map((photo) => [photo.src, photo]));
  return withPhotos(
    project,
    srcs.map(
      (src) =>
        known.get(src) ?? { src, alt: project.title, ...(credit && { credit }) },
    ),
  );
}
/** Sets one of the project's own photos' credit, wherever it is kept. */
export function creditPhoto(
  project: Project,
  src: string,
  credit: PhotoCredit,
) {
  return withPhotos(
    project,
    ownPhotos(project).map((photo) =>
      photo.src === src
        ? { src, ...(photo.alt && { alt: photo.alt }), ...photoCredit(credit) }
        : photo,
    ),
  );
}

/**
 * Text as it reads in an address: `Møre og Romsdal` as `more-og-romsdal`,
 * `CO₂-lagring` as `co2-lagring`.
 */
export function slugify(text: string, limit = 60) {
  const slug = text
    .toLocaleLowerCase("nb")
    .replaceAll("æ", "ae")
    .replaceAll("ø", "o")
    .replaceAll("å", "a")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (slug.length <= limit) return slug;
  const cut = slug.slice(0, limit);
  return cut.slice(0, cut.lastIndexOf("-") > 0 ? cut.lastIndexOf("-") : limit);
}
/** A project's page: `/prosjekt/fornebubanen`, by its slug; see `lib/db/slugs.ts`. */
/** A project with nothing filled in, such as to read research into. */
export const blankProject: Project = {
  id: "",
  title: "",
  description: "",
  website: "",
  city: "",
  district: "",
  categories: [],
  status: "planned",
  year: "",
  timeline: [
    { id: "proposed", phase: "proposed" },
    { id: "planned", phase: "planned", now: true },
    { id: "construction", phase: "construction" },
    { id: "completed", phase: "completed" },
  ],
  developer: "",
  center: [0, 0],
  geometry: [],
  geometryType: "area",
  image: "",
  comments: 0,
  updated: "",
  updates: [],
};
export function projectHref(id: string, slug?: string) {
  return `/prosjekt/${slug || encodeURIComponent(id)}`;
}
/** The project a page's address names among `projects`, by its slug. */
export function findRouteProject<T extends Pick<Project, "slug">>(
  param: string,
  projects: T[],
) {
  return projects.find((project) => project.slug === param);
}
/** "District, City", or just the city when there is no separate district. */
export function projectPlace(project: Pick<Project, "district" | "city">) {
  return project.district && project.district !== project.city
    ? `${project.district}, ${project.city}`
    : project.city;
}
/** Stored when a project has no known developer; shown as empty. */
export const unknownDeveloper = "Ikke oppgitt";

/**
 * So much (kroner, kilometres) in a unit, as `Intl.NumberFormat("nb-NO")` writes it with
 * at most so many digits after the comma. By hand: the browser's first
 * number format takes some 10 ms to make, 60 of a slow phone's, and the
 * list's budgets asked for one as the page hydrated.
 */
export function numberIn(amount: number, unit: number, digits: number) {
  const parts = 10 ** digits;
  const rounded = Math.round(amount / (unit / parts));
  const whole = String(Math.floor(rounded / parts)).replace(/\B(?=(\d{3})+$)/g, "\u00a0");
  const rest = digits ? String(rounded % parts).padStart(digits, "0").replace(/0+$/, "") : "";
  return rest ? `${whole},${rest}` : whole;
}

/**
 * A budget as it reads on the page, rounded to what's worth saying:
 * `4,2 mrd. kr`, `850 mill. kr`, `350 000 kr`. `exact` keeps every
 * million, as the editor shows it to change (`4,235 mrd.`), without `kr`.
 */
export function formatBudget(kroner: number, exact = false) {
  const unit = exact ? "" : " kr";
  if (kroner >= 1e9)
    return `${numberIn(kroner, 1e9, exact ? 3 : kroner < 1e11 ? 1 : 0)} mrd.${unit}`;
  if (kroner >= 1e6)
    return `${numberIn(kroner, 1e6, exact ? 3 : kroner < 1e7 ? 1 : 0)} mill.${unit}`;
  return `${numberIn(kroner, 1, 0)}${exact ? "" : " kr"}`;
}

/** Below this, a budget is surely in millions or billions with the unit left off. */
const smallestBudget = 100_000;

/**
 * A budget as typed (`4,2 mrd.`, `850 mill. kr`, `1 200 000 000`), in whole
 * kroner. Empty is no budget; what can't be read, or is too small to be
 * one, is NaN.
 */
export function parseBudget(text: string): number | undefined {
  const typed = text.trim().toLocaleLowerCase("nb-NO");
  if (!typed) return undefined;
  const match =
    /^(\d[\d\s]*(?:[.,]\d+)?)\s*(mrd|milliard(?:er)?|mill|mln|million(?:er)?|mnok)?\.?\s*(kr|kroner|nok)?\.?$/.exec(
      typed,
    );
  if (!match) return NaN;
  const unit = match[2] ?? "";
  const billions = /^(mrd|milliard)/.test(unit);
  // "1.200 mill." is a thousand and two hundred: a dot before three digits
  // parts thousands, but for billions, which are given to the million.
  const digits = match[1].replace(/\s/g, "").replace(billions ? "" : /\.(?=\d{3}$)/, "");
  const amount = Number(digits.replace(",", "."));
  const scale = billions ? 1e9 : unit ? 1e6 : 1;
  const kroner = Math.round(amount * scale);
  return kroner >= smallestBudget ? kroner : NaN;
}
export function centroid(points: Point[]): Point {
  return [
    points.reduce((sum, point) => sum + point[0], 0) / points.length,
    points.reduce((sum, point) => sum + point[1], 0) / points.length,
  ];
}
/** Older projects predate `created`; their first post stands in. */
export function projectAddedAt(project: ListProject) {
  return (
    project.created ??
    project.updates
      .filter(isPost)
      .reduce(
        (first, update) => (update.date < first ? update.date : first),
        project.updated,
      )
  );
}
// Map colours; the map can't read CSS variables. Keep in sync with --color-status-*.
export const statuses: Record<Status, { label: string; color: string }> = {
  proposed: { label: "Foreslått", color: "#9ca39f" },
  planned: { label: "Planlegges", color: "#7383ba" },
  construction: { label: "Under bygging", color: "#d59a42" },
  completed: { label: "Ferdigstilt", color: "#4f9279" },
};
export const statusOrder = Object.keys(statuses) as Status[];
/** Preset views for drawing maps, suggested when entering a project's place. */
export const cities: Record<string, { center: Point; zoom: number }> = {
  Oslo: { center: [59.912, 10.747], zoom: 13 },
  Bergen: { center: [60.391, 5.323], zoom: 13 },
  Trondheim: { center: [63.432, 10.401], zoom: 13 },
  Stavanger: { center: [58.969, 5.738], zoom: 13 },
};
/**
 * "Norge": southern Norway up to Trondheim, where nearly everyone's
 * projects are, centred between Kristiansand and Trondheim so both sit as
 * far from the map's edge; south-west and north-east corners. Zoom 6.5 on
 * a desktop.
 */
export const norwayBounds: [Point, Point] = [
  [56.7, 4.9],
  [64.6, 16.6],
];
export type Bounds = {
  south: number;
  west: number;
  north: number;
  east: number;
};
/** The map's view; `zoom` decides whether alignments show as their dot. */
export type ViewBounds = Bounds & { zoom?: number };
// Below this zoom alignments collapse to a dot halfway along them: wider
// than a county, even long lines are short scribbles.
const lineDotZoom = 8;
// Below this zoom areas collapse to a dot on their centre.
const areaDotZoom = 12;
// Smaller projects collapse sooner, once they'd be shorter or narrower than
// this on screen, in pixels: a line along its length, an area across.
const lineDotLength = 40;
const areaDotExtent = 24;
// However small, a project shows as its shape zoomed in this far.
const maxDotZoom = 16;
/**
 * Below this zoom the project shows as its dot: at the latest where every
 * alignment or area does, sooner when it's small enough to be a scribble.
 */
export function dotZoomOf(project: ListProject) {
  // A dot on an address stays one, however close.
  if (isDot(project)) return Infinity;
  const line = project.geometryType === "line";
  const { pixels } = projectedShape(project);
  const fits = pixels > 0
    ? Math.log2((line ? lineDotLength : areaDotExtent) / pixels)
    : maxDotZoom;
  return Math.min(Math.max(line ? lineDotZoom : areaDotZoom, fits), maxDotZoom);
}
/** Whether it shows as its dot at a zoom. */
export function isDotAt(project: ListProject, zoom: number) {
  const line = project.geometryType === "line";
  // None shows as itself before the first of these; and one that reaches
  // that far is as long at least. Its length needn't be known, then.
  if (zoom < (line ? lineDotZoom : areaDotZoom)) return true;
  if (line && reachOf(project) * 2 ** zoom >= lineDotLength) return false;
  return zoom < dotZoomOf(project);
}
/** How far a project's shape reaches, corner to corner, in pixels at zoom 0. */
export const reachOf = (project: ListProject) => projectedShape(project).reach;
/**
 * A project placed on one spot (its address) rather than drawn: a dot on
 * the map at every zoom.
 */
export const isDot = (project: Pick<ListProject, "geometry" | "geometryType">) =>
  project.geometryType === "area" && project.geometry.length === 1;
/** The point halfway along a line, so its dot sits on the alignment. */
export function lineMidpoint(points: Point[]): Point {
  if (points.length < 2) return points[0];
  // Longitude shrinks with latitude; this keeps lengths roughly true.
  const scale = Math.cos((points[0][0] * Math.PI) / 180);
  const legTo = (next: number) => Math.hypot(points[next][0] - points[next - 1][0], (points[next][1] - points[next - 1][1]) * scale);
  let total = 0;
  for (let next = 1; next < points.length; next++) total += legTo(next);
  let remaining = total / 2;
  for (let next = 1; next < points.length; next++) {
    const length = legTo(next);
    if (remaining <= length && length > 0) {
      const [lat, lng] = points[next - 1];
      const [nextLat, nextLng] = points[next];
      const t = remaining / length;
      return [lat + (nextLat - lat) * t, lng + (nextLng - lng) * t];
    }
    remaining -= length;
  }
  return points[points.length - 1];
}
// Web Mercator, where the map draws its shapes' sides as straight lines.
const mercator = ([lat, lng]: Point): Point => [
  lng,
  Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)),
];
/**
 * A project's shape in Mercator, each part worked out once it's asked for:
 * the page asks which projects its first view holds, all but a few told by
 * their extents or their dots alone, and every point projected for it held
 * the opening map back.
 */
class ProjectedShape {
  constructor(private project: ListProject) {}
  private heldExtent?: { min: Point; max: Point };
  /** Its lowest corner and its highest. */
  get extent() {
    return (this.heldExtent ??= this.corners());
  }
  /** How far it is from the one to the other, in pixels at zoom 0. */
  get reach() {
    if (!this.project.geometry.length) return 0;
    const { min, max } = this.extent;
    return (Math.hypot(((max[0] - min[0]) * Math.PI) / 180, max[1] - min[1]) * 256) / (2 * Math.PI);
  }
  private corners(): { min: Point; max: Point } {
    if (!this.project.geometry.length) return { min: [Infinity, Infinity], max: [-Infinity, -Infinity] };
    // Mercator keeps the order of what it's given: the corners are the points' own.
    let south = Infinity;
    let west = Infinity;
    let north = -Infinity;
    let east = -Infinity;
    for (const point of this.project.geometry) {
      const lat = point[0];
      const lng = point[1];
      if (lat < south) south = lat;
      if (lng < west) west = lng;
      if (lat > north) north = lat;
      if (lng > east) east = lng;
    }
    return { min: mercator([south, west]), max: mercator([north, east]) };
  }
  private heldPoints?: Point[];
  get points() {
    return (this.heldPoints ??= this.project.geometry.map(mercator));
  }
  private heldDot?: Point;
  get dot() {
    const { geometry, center } = this.project;
    return (this.heldDot ??= mercator(geometry.length ? lineMidpoint(geometry) : center));
  }
  private heldCenter?: Point;
  get center() {
    return (this.heldCenter ??= mercator(this.project.center));
  }
  private heldPixels?: number;
  /** A line's length or an area's widest side, in pixels at zoom 0, which draws the world 256 wide (each zoom step twice that). */
  get pixels() {
    return (this.heldPixels ??= (this.measure() * 256) / (2 * Math.PI));
  }
  /** The same in Mercator radians (x here is in degrees, y in radians). */
  private measure() {
    const radians = Math.PI / 180;
    const { geometry, geometryType } = this.project;
    if (geometryType !== "line") {
      const { min, max } = this.extent;
      return geometry.length ? Math.max((max[0] - min[0]) * radians, max[1] - min[1]) : 0;
    }
    let sum = 0;
    let before: Point | null = null;
    for (const point of geometry) {
      const at = mercator(point);
      if (before) sum += Math.hypot((at[0] - before[0]) * radians, at[1] - before[1]);
      before = at;
    }
    return sum;
  }
}
/** A view's corners in Mercator, once for the hundreds of projects asked of. */
const projectedViews = new WeakMap<ViewBounds, Bounds>();
function projectedBounds(bounds: ViewBounds) {
  let view = projectedViews.get(bounds);
  if (!view) {
    const [west, south] = mercator([bounds.south, bounds.west]);
    const [east, north] = mercator([bounds.north, bounds.east]);
    projectedViews.set(bounds, (view = { west, south, east, north }));
  }
  return view;
}
// Once per project: the list checks every project on each frame the map moves.
const projected = new WeakMap<ListProject, ProjectedShape>();
function projectedShape(project: ListProject) {
  let shape = projected.get(project);
  if (!shape) projected.set(project, (shape = new ProjectedShape(project)));
  return shape;
}
/**
 * Whether any part of the project as drawn lies inside `bounds`: a corner,
 * a side crossing it, or an area around all of it. Not its bounding box, so
 * a bend or a slanted alignment passing outside doesn't count. Zoomed out,
 * an alignment is its dot.
 */
export function projectInBounds(project: ListProject, bounds: ViewBounds) {
  const { west, south, east, north } = projectedBounds(bounds);
  const inside = ([x, y]: Point) =>
    x >= west && x <= east && y >= south && y <= north;
  const shape = projectedShape(project);
  if (!project.geometry.length) return inside(shape.dot);
  const line = project.geometryType === "line";
  // Zoomed out, an area's dot sits on its centre.
  if (!line && inside(shape.center)) return true;
  const { min, max } = shape.extent;
  // Nowhere near the view, or all of it inside: no need to look closer.
  if (min[0] > east || max[0] < west || min[1] > north || max[1] < south)
    return false;
  if (min[0] >= west && max[0] <= east && min[1] >= south && max[1] <= north)
    return true;
  if (line && bounds.zoom !== undefined && isDotAt(project, bounds.zoom)) return inside(shape.dot);
  const { points } = shape;
  if (points.some(inside)) return true;
  // Liang–Barsky: whether the side from a to b crosses the view.
  const crosses = ([ax, ay]: Point, [bx, by]: Point) => {
    let from = 0;
    let to = 1;
    const dx = bx - ax;
    const dy = by - ay;
    for (const [p, q] of [
      [-dx, ax - west],
      [dx, east - ax],
      [-dy, ay - south],
      [dy, north - ay],
    ]) {
      if (p === 0) {
        if (q < 0) return false;
      } else if (p < 0) from = Math.max(from, q / p);
      else to = Math.min(to, q / p);
      if (from > to) return false;
    }
    return true;
  };
  const sides = line ? points.length - 1 : points.length;
  for (let side = 0; side < sides; side++)
    if (crosses(points[side], points[(side + 1) % points.length])) return true;
  if (line || points.length < 3) return false;
  // No corner or side in view: either the area holds all of it, or none.
  return insidePolygon([(west + east) / 2, (south + north) / 2], points);
}
const nbMonthsShort = [
  "jan.",
  "feb.",
  "mars",
  "apr.",
  "mai",
  "juni",
  "juli",
  "aug.",
  "sep.",
  "okt.",
  "nov.",
  "des.",
];
/** A date's parts: a day as written, a moment as the day it was in Norway. */
function dateParts(date: string) {
  const time = date.length > 10 ? Date.parse(date) : NaN;
  const day = Number.isNaN(time) ? date.slice(0, 10) : osloDay(time);
  const [year, month, dayOfMonth] = day.split("-").map(Number);
  return { year, month, day: dayOfMonth };
}
export function formatDate(date: string) {
  const { month, day } = dateParts(date);
  return `${day}. ${nbMonthsShort[month - 1]}`;
}
/** The day with its month in full, as it reads in a sentence: "18. november". */
export function formatDayMonth(date: string) {
  const { month, day } = dateParts(date);
  return `${day}. ${monthNames[month - 1]}`;
}
export function formatDateYear(date: string) {
  const { year, month, day } = dateParts(date);
  return `${day}. ${nbMonthsShort[month - 1]} ${year}`;
}
/**
 * When a date runs, in ms: a whole year, a month, or, for a moment, just
 * that moment.
 */
export function datePeriod(date: string): [number, number] {
  if (date.length > 7) {
    const time = Date.parse(date);
    return [time, time];
  }
  const [year, month] = date.split("-").map(Number);
  return month
    ? [Date.UTC(year, month - 1, 1), Date.UTC(year, month, 1)]
    : [Date.UTC(year, 0, 1), Date.UTC(year + 1, 0, 1)];
}
/** The middle of a date's period, in ms. */
export function dateTime(date: string) {
  const [from, to] = datePeriod(date);
  return (from + to) / 2;
}
/** An event's date: a post's day, or an event's month or year. */
export function formatEventDate(date: string) {
  return date.length > 7 ? formatDateYear(date) : formatPhaseDate(date);
}
/** A photo's date: a year, a month or a day. */
export function formatPhotoDate(date: string) {
  return date.length > 7 ? formatDateYear(date) : formatPhaseDate(date);
}
/** A phase date: `2024`, or `2024-03` as "mars 2024". */
export function formatPhaseDate(date: string) {
  const [year, month] = date.split("-");
  return month ? `${nbMonthsShort[Number(month) - 1]} ${year}` : year;
}
/** The year a project is done or due; none while it's only proposed. */
export function finishYear(project: Pick<Project, "status" | "year">) {
  return project.status === "proposed" ? "" : project.year;
}

const relativeUnits = [
  { seconds: 31_557_600, one: "år", many: "år" },
  { seconds: 2_629_800, one: "måned", many: "måneder" },
  { seconds: 604_800, one: "uke", many: "uker" },
  { seconds: 86_400, one: "dag", many: "dager" },
  { seconds: 3_600, one: "time", many: "timer" },
  { seconds: 60, one: "minutt", many: "minutter" },
];
export function formatRelative(date: string, now: number) {
  const elapsed = Math.max(0, (now - Date.parse(date)) / 1000);
  for (const unit of relativeUnits) {
    const count = Math.floor(elapsed / unit.seconds);
    if (count < 1) continue;
    // By the calendar: the evening before last is no longer yesterday.
    if (unit.one === "dag" && count === 1)
      return osloDay(Date.parse(date)) === osloDay(now - 86_400_000) ? "i går" : "for 2 dager siden";
    return `for ${count} ${count === 1 ? unit.one : unit.many} siden`;
  }
  return "nå nettopp";
}
// Relative times read best while recent; past this, a date is clearer.
export const relativeTimeLimit = 30 * 86_400_000;
