/**
 * Raw input: a project's facts as one JSON object, pasted into the project
 * editors to fill them in. The research skill (`.agents/skills/research`)
 * writes it; its SKILL.md describes the format for the agent. In short:
 *
 * ```json
 * {
 *   "planfri": 2,
 *   "title": "Sandbukta – Moss – Såstad",
 *   "categories": ["Jernbane"],
 *   "city": "Østfold",
 *   "district": "Moss",
 *   "timeline": [
 *     { "phase": "proposed", "date": "1996", "source": "https://…" },
 *     { "phase": "planned", "date": "2014", "source": "https://…" },
 *     { "phase": "construction", "date": "2019-06", "source": "https://…", "now": true },
 *     { "phase": "completed", "date": "2029", "source": "https://…" }
 *   ],
 *   "events": [
 *     {
 *       "date": "2019-03",
 *       "title": "Reguleringsplan vedtatt",
 *       "body": "Moss bystyre vedtok …",
 *       "source": "https://www.moss.kommune.no/…"
 *     }
 *   ],
 *   "consultations": [
 *     {
 *       "title": "Planprogram for Fornebubanen",
 *       "opened": "2026-11-20",
 *       "deadline": "2027-01-15",
 *       "by": "Oslo kommune",
 *       "url": "https://www.oslo.kommune.no/…",
 *       "body": "…"
 *     }
 *   ],
 *   "sources": { "description": "https://…", "budget": "https://…" },
 *   "description": "…\n\n(Fra Bane NOR)",
 *   "developer": "Bane NOR",
 *   "budget": "4,2 mrd.",
 *   "plans": ["NTP 2025–2036"],
 *   "estimates": {
 *     "budget": [{ "value": "2,9 mrd.", "date": "2017", "source": "https://…" }],
 *     "completed": [{ "value": "2025", "date": "2017", "source": "https://…" }]
 *   },
 *   "website": "https://www.banenor.no/…",
 *   "shape": "line",
 *   "address": "Kirkegata 3, 1530 Moss",
 *   "point": [59.43578, 10.66024],
 *   "partOf": "InterCity Vestfoldbanen",
 *   "related": ["Ny Moss stasjon"]
 * }
 * ```
 *
 * `partOf` names the programme the project is a section of, and `related`
 * projects it hangs together with, by title (or id) as they're on Planfri;
 * `"programme": true` makes the new project a programme of its own, and a
 * programme's `sections` name its sections in order, along the route.
 *
 * `timeline` lists the project's way in order, each step a phase (or
 * `shelved`, a proposal set aside) with when it began (Ferdig's: when it's
 * done or due) and the page that says so; `now` marks where it is. A phase
 * may come more than once (planned, shelved, planned again); one it never
 * had is left out. It replaces the timeline the form has, keeping the
 * steps it knows.
 *
 * The first version (`"planfri": 1`) gave one date per phase instead,
 * `"timeline": { "planned": "2014", … }`, with `status`, phases it never
 * had in `skip` and each date's page in `sources` by phase. It's still
 * read: each date and source goes to the step of its phase nearest where
 * the project is, `status` puts "Nå" on that phase's.
 *
 * An event's `body` tells it in full, under its title in Oppdateringer.
 * One with the `id` of an event the project has changes it to what's
 * written here, a text or source left out taken away; the rest are new, and
 * those the list leaves out stay. One without an id that's there already, by
 * its title and year, only gets the text and source it lacks.
 * `sources.description` names the page the description is from, and
 * `sources.budget`, `sources.developer` and `sources.plans` those the
 * budget, the developer and the plans are from. `plans` names the plans
 * that fund or start it (a period of NTP, a KVU, a regional plan), added to
 * those it has.
 * A consultation (høring) is an event that opened on a day (or in a month)
 * and takes input until its `deadline`, a day, at `url`.
 * `budget` may be an estimate, `"Est. 53,2 mrd. kr"`: Planfri keeps the figure,
 * and the description says it's an estimate.
 * `address` is where a project stands by its street address, and `point`
 * that address's spot, `[lat, lng]`, looked up by the research script
 * (Kartverket's addresses): a project not yet drawn gets a dot there (a
 * drawing of that one point, shown as a dot however close the map is), and
 * needs no drawing to be added.
 * `drawing` names what the project's line or area is made of (OpenStreetMap
 * elements, a route through places, an address's building or plot; see
 * `agent-drawing.ts`); the research script builds it into `geometry`, its
 * points `[lat, lng]` (an area's outline without its closing point), drawn
 * as `shape` says. The drawing replaces the one the form has.
 * `estimates` lists earlier figures for the budget and the year it's due:
 * each the value then, when it was given and the page that says so.
 * `photos` lists the project's own photos, the cover first, each by its
 * address on Planfri (`url`) with its `credit`, `source`, `date` and `alt`;
 * photos it has that the list leaves out follow, so research only adds
 * photos and orders them (see `readPhotos`).
 *
 * `crossSections` lists a street's cross-sections, today's and planned,
 * their strips as short text (`"walk 2.5"`); see `research-sections.ts`.
 * `mapDrawing` holds what's drawn of the place from above, its elements by
 * id in plain coordinates; see `research-drawing.ts`.
 *
 * Every key is optional; what's left out leaves the form as it is. The
 * reading is lenient: text around the object (a code fence, the agent's
 * message) is ignored, Norwegian names work for statuses and phases, and
 * dates may be typed as in the form (`3.2026`). What can't be used is left
 * out with a warning, in Norwegian, for the editor to show.
 */
import {
  centroid,
  isCategoryName,
  isPost,
  normalizeCategories,
  ownPhotos,
  parseBudget,
  photoCredit,
  type ProjectImage,
  withPhotos,
  type ListProject,
  type PhaseStep,
  type Point,
  type Project,
  type ProjectUpdate,
  type Status,
  statuses,
  statusOrder,
  withEvents,
  factSourceKeys,
  type FactKey,
} from "./data";
import { isDay, osloDay } from "./consultations";
import { inNorway } from "./geometry";
import { projectPlans } from "./plans";
import { readDrawing } from "./research-drawing";
import { readSections } from "./research-sections";
import {
  addPhase,
  keepIds,
  moveTo,
  nearestIndex,
  newStepId,
  nowIndex,
  phaseLabels,
  setNow,
  type Standing,
} from "./timeline";

type Phase = Status;

const fold = (text: string) =>
  text.trim().toLocaleLowerCase("nb").replace(/[\s_-]+/g, " ");

/** Names a status or phase goes by, folded, beside its own id. */
const phaseAliases: Record<Phase, string[]> = {
  proposed: ["proposed", "foreslått", "forslag", "idé", "ide"],
  planned: ["planned", "planlegges", "planlagt", "planlegging", "planstart", "plan"],
  construction: [
    "construction",
    "under bygging",
    "bygging",
    "byggestart",
    "under construction",
  ],
  completed: ["completed", "ferdig", "ferdigstilt", "ferdigår", "åpning", "done"],
};

function phaseOf(value: unknown): Phase | undefined {
  if (typeof value !== "string") return undefined;
  const name = fold(value);
  return statusOrder.find((phase) => phaseAliases[phase].includes(name));
}

/** Names a proposal set aside goes by, folded. */
const shelvedAliases = ["shelved", "lagt på is", "på is", "skrinlagt", "lagt bort"];

/** A status, or "Lagt på is", from its name. */
function standingOf(value: unknown): Standing | undefined {
  if (typeof value === "string" && shelvedAliases.includes(fold(value)))
    return "shelved";
  return phaseOf(value);
}

/** A year or a month as stored (`2024`, `2024-03`), from what's likely typed. */
function monthOrYear(value: unknown): string | undefined {
  const text = typeof value === "number" ? String(value) : value;
  if (typeof text !== "string") return undefined;
  const typed = text.trim();
  if (/^\d{4}$/.test(typed)) return typed;
  const stored = /^(\d{4})-(\d{1,2})(-\d{1,2})?$/.exec(typed);
  const written = /^(\d{1,2})[./](\d{4})$/.exec(typed);
  const [year, month] = stored
    ? [stored[1], stored[2]]
    : written
      ? [written[2], written[1]]
      : [];
  if (!year || !month || Number(month) < 1 || Number(month) > 12)
    return undefined;
  return `${year}-${month.padStart(2, "0")}`;
}

/** A day as stored (`2027-01-15`), from what's likely typed (`15.1.2027`). */
function day(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const typed = value.trim();
  const stored = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(typed);
  const written = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(typed);
  const [year, month, date] = stored
    ? [stored[1], stored[2], stored[3]]
    : written
      ? [written[3], written[2], written[1]]
      : [];
  if (!year) return undefined;
  const result = `${year}-${month!.padStart(2, "0")}-${date!.padStart(2, "0")}`;
  return isDay(result) ? result : undefined;
}

/** `2024-03` as the form shows it: `03.2024`. */
const typed = (date: string) => date.split("-").reverse().join(".");

const text = (value: unknown, max: number) =>
  typeof value === "string" ? value.trim().slice(0, max) : undefined;

const httpsLink = (url: string) => /^https:\/\/[^\s/]+\.[^\s]+$/.test(url);

/** The first of `keys` that `entry` has, as text. */
const first = (entry: object, keys: string[], max: number) => {
  for (const key of keys) {
    const value = text((entry as Record<string, unknown>)[key], max);
    if (value) return value;
  }
  return undefined;
};

const onEarth = (point: unknown) =>
  Array.isArray(point) &&
  point.length === 2 &&
  point.every((value) => typeof value === "number") &&
  Math.abs(point[0]) <= 90 &&
  Math.abs(point[1]) <= 180;

/** The JSON object in what was pasted, wherever it sits in the text. */
function objectIn(pasted: string): Record<string, unknown> | undefined {
  const start = pasted.indexOf("{");
  const end = pasted.lastIndexOf("}");
  if (start < 0 || end < start) return undefined;
  try {
    const value: unknown = JSON.parse(pasted.slice(start, end + 1));
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/** The form's fields, as the summary after filling names them. */
export type RawInputField =
  | "title"
  | "categories"
  | "place"
  | "timeline"
  | "description"
  | "photos"
  | "developer"
  | "budget"
  | "plans"
  | "website"
  | "partOf"
  | "sections"
  | "related"
  | "crossSections"
  | "mapDrawing"
  | "geometry";

export type RawInputResult =
  | {
      patch: Partial<Project>;
      /** The fields the patch fills, in form order. */
      filled: RawInputField[];
      warnings: string[];
      /** The address its dot is on, as the research gave it. */
      address?: string;
    }
  | { error: string };

const known = new Set([
  "planfri",
  "title",
  "categories",
  "category",
  "city",
  "place",
  "district",
  "status",
  "timeline",
  "phases",
  "skip",
  "skipped",
  "events",
  "consultations",
  "sources",
  "description",
  "developer",
  "budget",
  "plans",
  "estimates",
  "website",
  "shape",
  "address",
  "point",
  "drawing",
  "geometry",
  "partOf",
  "programme",
  "sections",
  "related",
  "photos",
  "crossSections",
  "mapDrawing",
  // For the server that publishes it (`distinctOf`).
  "distinct",
]);

/**
 * Whether text is research for sure, named by its `planfri` key: a paste
 * anywhere in an editor fills it then, not only one into the raw input.
 */
export function isRawInput(pasted: string) {
  if (!pasted.includes('"planfri"')) return false;
  return objectIn(pasted)?.planfri !== undefined;
}

/** Each filled field as the summary names it. */
export const rawFieldNames: Record<RawInputField, string> = {
  title: "prosjektnavn",
  categories: "kategori",
  place: "sted",
  timeline: "tidslinje",
  description: "beskrivelse",
  photos: "bilder",
  developer: "utvikler",
  budget: "budsjett",
  plans: "planer",
  website: "prosjektlenke",
  partOf: "program",
  sections: "delstrekninger",
  related: "relaterte prosjekter",
  crossSections: "gatesnitt",
  mapDrawing: "karttegning",
  geometry: "plassering",
};

/** "a, b og c". */
export const joinNames = (items: string[]) =>
  items.length > 1
    ? `${items.slice(0, -1).join(", ")} og ${items.at(-1)}`
    : (items[0] ?? "");

/** Which fact a source's key names (`budget`, `utvikler`), if one. */
function factOf(key: string): FactKey | undefined {
  const folded = fold(key);
  if (["budget", "budsjett", "kostnad"].includes(folded)) return "budget";
  if (["developer", "utvikler", "byggherre", "utbygger"].includes(folded)) return "developer";
  if (["plans", "plan", "planer"].includes(folded)) return "plans";
  return undefined;
}

/** The path of a photo's address on Planfri (`https://www.planfri.no/api/uploads/…` or the path itself). */
function photoPath(url: string) {
  if (url.startsWith("/") && !url.startsWith("//")) return url.replace(/[?#].*$/, "");
  try {
    return new URL(url).pathname;
  } catch {
    return undefined;
  }
}

/** Where an image is kept once uploaded to Planfri. */
export const uploadedPhoto = /^\/api\/uploads\/[a-f0-9]{32}$/;
/** How a photo not yet copied to Planfri is warned about; the research script uploads it. */
export const photoNotUploaded = "Bildet er ikke lastet opp til Planfri";

/**
 * `photos`: the project's own photos in order, the first its cover. A photo
 * it has is named by its address (`url`); a new one by its address once
 * uploaded to Planfri (the research script's `suggest` uploads them). Each
 * may give its `credit`, `source` (the page it's from), `date` and `alt`.
 * Photos the project has that the list leaves out follow it, as they were:
 * research adds photos and orders them, never takes one away.
 */
function readPhotos(
  value: unknown,
  draft: Project,
  patch: Partial<Project>,
  filled: Set<RawInputField>,
  warnings: string[],
) {
  if (value === undefined) return;
  if (!Array.isArray(value)) {
    warnings.push("Bildene må være en liste");
    return;
  }
  const had = ownPhotos(draft);
  const photos: ProjectImage[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const entry = item as Record<string, unknown>;
    const url = first(entry, ["url", "src"], 2000);
    if (!url) {
      warnings.push("Et bilde mangler adressen sin (url)");
      continue;
    }
    const path = photoPath(url);
    const known = had.find((photo) => photo.src === url || photo.src === path);
    const src = known?.src ?? (path && uploadedPhoto.test(path) ? path : undefined);
    if (!src) {
      warnings.push(`${photoNotUploaded}: ${url}`);
      continue;
    }
    if (photos.some((photo) => photo.src === src)) continue;
    const source = text(entry.source, 2000);
    if (source && !httpsLink(source)) warnings.push(`Kilden må være en https-lenke: ${source}`);
    const date = text(entry.date, 10);
    const dated = date && /^\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?$/.test(date);
    if (date && !dated) warnings.push(`Forstod ikke datoen «${date}» for bildet`);
    const alt = text(entry.alt, 300);
    const credit = text(entry.credit, 300);
    photos.push({
      ...known,
      src,
      ...(alt && { alt }),
      ...photoCredit({
        ...known,
        ...(credit && { credit }),
        ...(source && httpsLink(source) && { source }),
        ...(dated && { date }),
      }),
    });
  }
  for (const photo of had) if (!photos.some((other) => other.src === photo.src)) photos.push(photo);
  const next = withPhotos(draft, photos);
  const before = withPhotos(draft, had);
  if (JSON.stringify(next) === JSON.stringify(before)) return;
  Object.assign(patch, next);
  filled.add("photos");
}

/** A budget marked as an estimate: `Est. 53,2 mrd.`, `ca. 4 mrd.`. */
export const estimatedBudget = /^\s*(est(imert|imated)?|anslått|ca)\.?\s+/i;

/**
 * What a paste fills in `draft` with: a patch of draft fields (dates as
 * typed), the fields it fills, and what it had to leave out.
 */
export function readRawInput(
  pasted: string,
  draft: Project,
  /** The projects on Planfri, which `partOf` and `related` name. */
  projects: ListProject[] = [],
): RawInputResult {
  const raw = objectIn(pasted);
  if (!raw || !Object.keys(raw).some((key) => known.has(key)))
    return { error: "Fant ingen prosjektdata i teksten" };
  if (typeof raw.planfri === "number" && raw.planfri > 2)
    return { error: "Formatet er nyere enn denne versjonen av Planfri" };
  const patch: Partial<Project> = {};
  const filled = new Set<RawInputField>();
  const warnings: string[] = [];

  const title = text(raw.title, 100);
  if (title) {
    patch.title = title;
    filled.add("title");
  }

  const named = [raw.categories ?? raw.category]
    .flat()
    .filter((name): name is string => typeof name === "string")
    .map((name) => name.trim());
  if (named.length) {
    const unknown = named.filter((name) => !isCategoryName(name));
    for (const name of unknown)
      warnings.push(`Kjenner ikke kategorien «${name}»`);
    const categories = normalizeCategories(named);
    if (categories.length) {
      patch.categories = categories;
      filled.add("categories");
    }
  }

  const city = text(raw.city ?? raw.place, 80);
  if (city) {
    patch.city = city;
    filled.add("place");
  }
  const district = text(raw.district, 80);
  if (district !== undefined && (district || city)) {
    patch.district = district === city ? "" : district;
    filled.add("place");
  }

  // The timeline: the second version's steps in order, or the first's
  // dates per phase laid over the form's; then the first's `status` and
  // `skip`. Dates as typed in the form.
  let steps: PhaseStep[] = [...draft.timeline];
  let stepped = false;
  const label = (phase: Status) => statuses[phase].label;
  const timeline = raw.timeline ?? raw.phases;
  if (Array.isArray(timeline)) {
    const read: PhaseStep[] = [];
    let marked = -1;
    for (const item of timeline) {
      if (!item || typeof item !== "object") continue;
      const fields = item as Record<string, unknown>;
      const name = fields.phase ?? fields.status;
      const standing =
        fields.shelved === true && phaseOf(name) === "proposed"
          ? "shelved"
          : standingOf(name);
      if (!standing) {
        warnings.push(`Kjenner ikke fasen «${String(name)}»`);
        continue;
      }
      const phase: Status = standing === "shelved" ? "proposed" : standing;
      const value = fields.date;
      let date: string | undefined;
      if (value !== undefined && value !== null && value !== "") {
        const stored = monthOrYear(value);
        if (stored) date = typed(stored);
        else
          warnings.push(`Forstod ikke datoen «${String(value)}» for ${label(phase)}`);
      }
      const source = first(fields, ["source", "sourceUrl", "url"], 2000);
      if (source && !httpsLink(source))
        warnings.push(`Kilden må være en https-lenke: ${source}`);
      if (fields.now === true && marked < 0) marked = read.length;
      read.push({
        id: newStepId(),
        phase,
        ...(date && { date }),
        ...(source && httpsLink(source) && { source }),
        ...(standing === "shelved" && { shelved: true as const }),
      });
    }
    if (read.length) {
      // Where it is now: the step marked `now`; else the last of the
      // phase `status` names; else the last whose date has gone by.
      let now = marked;
      const named = raw.status === undefined ? undefined : standingOf(raw.status);
      if (now < 0 && named)
        now = read.findLastIndex((step) =>
          named === "shelved"
            ? step.shelved
            : step.phase === named && !step.shelved,
        );
      if (now < 0) {
        const month = osloDay(Date.now()).slice(0, 7);
        now = read.findLastIndex((step) => {
          const stored = step.date && monthOrYear(step.date);
          return Boolean(stored && stored <= month.slice(0, stored.length));
        });
        warnings.push("Tidslinjen sa ikke hvor prosjektet er nå (now)");
      }
      read[Math.max(now, 0)].now = true;
      steps = keepIds(read, draft.timeline);
      stepped = true;
    } else warnings.push("Tidslinjen hadde ingen faser Planfri kjenner");
  } else if (timeline && typeof timeline === "object") {
    // The first version: one date per phase, on the step of its phase
    // nearest where the project is, put on the line if it has none.
    for (const [key, value] of Object.entries(timeline)) {
      const phase = phaseOf(key);
      if (!phase) {
        warnings.push(`Kjenner ikke fasen «${key}»`);
        continue;
      }
      const empty = value === null || value === "";
      let index = nearestIndex(steps, phase);
      if (index < 0 && empty) continue;
      let date: string | undefined;
      if (!empty) {
        const stored =
          monthOrYear(value) ??
          (phase === "completed" ? /^\d{4}/.exec(String(value))?.[0] : undefined);
        if (!stored) {
          warnings.push(
            phase === "completed"
              ? `Forstod ikke ferdigåret «${String(value)}»`
              : `Forstod ikke datoen «${String(value)}» for ${label(phase)}`,
          );
          continue;
        }
        date = typed(stored);
      }
      if (index < 0) {
        const added = addPhase(steps, phase);
        steps = added.steps;
        index = steps.findIndex((step) => step.id === added.id);
      }
      const step = { ...steps[index] };
      delete step.date;
      steps[index] = date ? { ...step, date } : step;
    }
    stepped = true;
  }

  if (raw.status !== undefined && !Array.isArray(timeline)) {
    const named = standingOf(raw.status);
    if (!named) warnings.push(`Kjenner ikke statusen «${String(raw.status)}»`);
    else if (named === "shelved") {
      if (!steps[nowIndex(steps)]?.shelved) steps = moveTo(steps, "shelved");
      stepped = true;
    } else {
      // "Nå" on that phase's step nearest where it is; put on the line if
      // it has none.
      let index = nearestIndex(steps, named);
      if (index < 0) {
        const added = addPhase(steps, named);
        steps = added.steps;
        index = steps.findIndex((step) => step.id === added.id);
      }
      steps = setNow(steps, steps[index].id);
      stepped = true;
    }
  }

  const skip = raw.skip ?? raw.skipped;
  if (Array.isArray(skip)) {
    // Phases it never had come off the line, but the one it's in.
    for (const value of skip) {
      const phase = phaseOf(value);
      const current = steps[nowIndex(steps)];
      if (!phase || phase === current?.phase) {
        warnings.push(`Kan ikke ta bort fasen «${String(value)}»`);
        continue;
      }
      steps = steps.filter((step) => step.phase !== phase);
    }
    stepped = true;
  }

  if (Array.isArray(raw.events)) {
    const had = draft.updates.filter((update) => !isPost(update));
    /** Those it names by id, as they're written; the others. */
    const named = new Map<string, ProjectUpdate>();
    const events: ProjectUpdate[] = [];
    for (const event of raw.events) {
      const entry = event && typeof event === "object" ? event : {};
      const id = (entry as { id?: unknown }).id;
      const old = had.find((other) => other.id === id && !other.consultation);
      const name = text((entry as { title?: unknown }).title, 200);
      const value = (entry as { date?: unknown }).date;
      const date = monthOrYear(value);
      if (!name) continue;
      if (!date) {
        warnings.push(`Hendelsen «${name}» mangler en dato den kan bruke`);
        continue;
      }
      const body = first(entry, ["body", "description", "text"], 10_000);
      const source = first(entry, ["source", "sourceUrl", "url"], 2000);
      const linked = !source || httpsLink(source);
      if (!linked)
        warnings.push(`Kilden til «${name}» må være en https-lenke: ${source}`);
      if (old) {
        named.set(old.id, {
          ...old,
          title: name,
          date: monthOrYear(old.date) === date ? old.date : typed(date),
          body,
          sourceUrl: linked ? source : old.sourceUrl,
        });
        continue;
      }
      events.push({
        id: `m-${crypto.randomUUID().slice(0, 8)}`,
        title: name,
        date: typed(date),
        ...(body && { body }),
        ...(source && linked && { sourceUrl: source }),
      });
    }
    const alike = (a: ProjectUpdate, b: ProjectUpdate) =>
      a.title.trim() === b.title.trim() &&
      a.date === b.date &&
      (a.body?.trim() || undefined) === (b.body?.trim() || undefined) &&
      (a.sourceUrl?.trim() || undefined) === (b.sourceUrl?.trim() || undefined);
    let changed = false;
    const current = had.map((old) => {
      const written = named.get(old.id);
      if (!written || alike(old, written)) return old;
      changed = true;
      return written;
    });
    // The others are added to what's on the timeline; one there already
    // gets the text and source it lacks.
    const same = (a: ProjectUpdate, b: ProjectUpdate) =>
      fold(a.title) === fold(b.title) &&
      monthOrYear(a.date)?.slice(0, 4) === monthOrYear(b.date)?.slice(0, 4);
    const merged = current.map((other) => {
      const match = events.find((event) => same(event, other));
      if (!match) return other;
      const body = other.body?.trim() ? other.body : match.body;
      const sourceUrl = other.sourceUrl?.trim()
        ? other.sourceUrl
        : match.sourceUrl;
      if (body === other.body && sourceUrl === other.sourceUrl) return other;
      changed = true;
      return { ...other, body, sourceUrl };
    });
    const fresh = events.filter(
      (event) => !current.some((other) => same(event, other)),
    );
    if (fresh.length || changed) {
      patch.updates = withEvents(draft, [...merged, ...fresh]);
      filled.add("timeline");
    }
  }

  if (Array.isArray(raw.consultations)) {
    const current = (patch.updates ?? draft.updates).filter(
      (update) => !isPost(update),
    );
    let changed = false;
    for (const item of raw.consultations) {
      const entry = item && typeof item === "object" ? item : {};
      const name = first(entry, ["title", "name"], 120);
      if (!name) continue;
      const deadline = day(
        (entry as Record<string, unknown>).deadline ??
          (entry as Record<string, unknown>).frist,
      );
      if (!deadline) {
        warnings.push(`Høringen «${name}» mangler en frist den kan bruke`);
        continue;
      }
      const openedValue =
        (entry as Record<string, unknown>).opened ??
        (entry as Record<string, unknown>).date;
      // Opened on a day, else in a month or a year; unknown, on the day
      // it's read.
      const opened =
        day(openedValue) ??
        monthOrYear(openedValue) ??
        osloDay(Date.now());
      if (opened.slice(0, 10) > deadline) {
        warnings.push(`Fristen for «${name}» kommer før høringen åpnet`);
        continue;
      }
      const url = first(entry, ["url", "source", "sourceUrl"], 2000);
      if (!url || !httpsLink(url))
        warnings.push(
          url
            ? `Lenken til høringen «${name}» må være https: ${url}`
            : `Høringen «${name}» mangler lenke`,
        );
      const body = first(entry, ["body", "description", "text"], 5000);
      const by = first(entry, ["by", "authority", "consultingBody"], 200);
      const sourceUrl = url && httpsLink(url) ? url : undefined;
      const match = current.findIndex(
        (other) =>
          other.consultation &&
          (fold(other.title) === fold(name) ||
            (sourceUrl && other.sourceUrl === sourceUrl)),
      );
      const fresh: ProjectUpdate = {
        id:
          match >= 0
            ? current[match].id
            : `m-${crypto.randomUUID().slice(0, 8)}`,
        title: match >= 0 ? current[match].title : name,
        date: typed(opened),
        ...((body ?? (match >= 0 && current[match].body)) && {
          body: body ?? current[match].body,
        }),
        ...((sourceUrl ?? (match >= 0 && current[match].sourceUrl)) && {
          sourceUrl: sourceUrl ?? current[match].sourceUrl,
        }),
        consultation: {
          deadline,
          ...((by ?? (match >= 0 && current[match].consultation?.by)) && {
            by: by ?? current[match].consultation?.by,
          }),
        },
      };
      if (match >= 0) current[match] = { ...current[match], ...fresh };
      else current.push(fresh);
      changed = true;
    }
    if (changed) {
      patch.updates = withEvents(draft, current);
      filled.add("timeline");
    }
  }

  const sources = raw.sources;
  if (sources && typeof sources === "object" && !Array.isArray(sources)) {
    for (const [key, value] of Object.entries(sources)) {
      const url = text(value, 2000);
      if (!url) continue;
      const fact = factOf(key);
      if (fact) {
        if (!httpsLink(url)) warnings.push(`Kilden må være en https-lenke: ${url}`);
        else {
          patch[factSourceKeys[fact]] = url;
          filled.add(fact);
        }
        continue;
      }
      const about = ["description", "beskrivelse"].includes(fold(key))
        ? "description"
        : phaseOf(key);
      if (!about) {
        warnings.push(`Vet ikke hva kilden «${key}» gjelder`);
        continue;
      }
      if (!httpsLink(url)) {
        warnings.push(`Kilden må være en https-lenke: ${url}`);
        continue;
      }
      if (about === "description") {
        patch.descriptionSource = url;
        filled.add("description");
        continue;
      }
      // The first version's: the page that dates that phase's step.
      const index = nearestIndex(steps, about);
      if (index < 0) {
        warnings.push(`Tidslinjen har ingen ${phaseLabels[about]} å gi kilden: ${url}`);
        continue;
      }
      steps[index] = { ...steps[index], source: url };
      stepped = true;
    }
  }
  if (stepped) {
    patch.timeline = steps;
    filled.add("timeline");
  }

  const description = text(raw.description, 5000);
  if (description) {
    patch.description = description;
    filled.add("description");
  }
  readPhotos(raw.photos, draft, patch, filled, warnings);

  const developer = text(raw.developer, 100);
  if (developer) {
    patch.developer = developer;
    filled.add("developer");
  }
  if (raw.budget !== undefined && raw.budget !== null && raw.budget !== "") {
    // Kroner as a number, or as typed in the form (`4,2 mrd.`); an estimate
    // (`Est. 53,2 mrd. kr`) reads as its figure, the description saying so.
    const budget =
      typeof raw.budget === "number"
        ? parseBudget(String(raw.budget))
        : typeof raw.budget === "string"
          ? parseBudget(raw.budget.replace(estimatedBudget, ""))
          : NaN;
    if (budget !== undefined && !Number.isNaN(budget)) {
      patch.budget = budget;
      filled.add("budget");
    } else warnings.push(`Forstod ikke budsjettet «${String(raw.budget)}»`);
  }
  if (Array.isArray(raw.plans)) {
    const named = raw.plans.map((plan) => text(plan, 120)).filter((plan): plan is string => !!plan);
    const plans = projectPlans({ plans: [...(draft.plans ?? []), ...named] });
    if (plans.length > (draft.plans?.length ?? 0)) {
      patch.plans = plans;
      filled.add("plans");
    }
  }
  const estimates = raw.estimates;
  if (estimates && typeof estimates === "object" && !Array.isArray(estimates))
    for (const [key, list] of Object.entries(estimates)) {
      const folded = fold(key);
      const budget = ["budget", "budsjett", "kostnad"].includes(folded);
      if (!budget && phaseOf(key) !== "completed" && folded !== "year") {
        warnings.push(`Kjenner ikke anslagene «${key}»`);
        continue;
      }
      const read: { value: number | string; date: string; source: string }[] = [];
      for (const entry of Array.isArray(list) ? list : []) {
        if (!entry || typeof entry !== "object") continue;
        const fields = entry as Record<string, unknown>;
        const given = fields.value ?? fields[budget ? "budget" : "year"];
        const value = budget
          ? parseBudget(String(given ?? ""))
          : /^\d{4}/.exec(String(given ?? ""))?.[0];
        const date = monthOrYear(fields.date);
        const source = text(fields.source, 2000);
        if (
          value === undefined ||
          (typeof value === "number" && Number.isNaN(value)) ||
          !date ||
          !source ||
          !httpsLink(source)
        ) {
          warnings.push(
            `Forstod ikke det tidligere anslaget «${String(given)}» (trenger verdi, år og https-kilde)`,
          );
          continue;
        }
        read.push({ value, date: typed(date), source });
      }
      if (!read.length) continue;
      if (budget) {
        patch.budgetEstimates = read as { value: number; date: string; source: string }[];
        filled.add("budget");
      } else {
        patch.yearEstimates = read as { value: string; date: string; source: string }[];
        filled.add("timeline");
      }
    }
  const website = text(raw.website, 2000);
  if (website) {
    if (httpsLink(website)) {
      patch.website = website;
      filled.add("website");
    } else warnings.push(`Lenken må være https: ${website}`);
  }

  // How it's drawn: only before anything is, so a drawing never changes.
  if (raw.shape !== undefined && !draft.geometry.length) {
    const shape = fold(String(raw.shape));
    if (["line", "trasé", "trase", "linje"].includes(shape))
      patch.geometryType = "line";
    else if (["area", "område", "omrade"].includes(shape))
      patch.geometryType = "area";
    else warnings.push(`Kjenner ikke formen «${String(raw.shape)}»`);
  }

  // A dot on its address: only before anything is drawn, as the shape.
  const address =
    typeof raw.address === "string" && raw.address.trim()
      ? raw.address.trim()
      : undefined;
  if (raw.point !== undefined && !draft.geometry.length && raw.programme !== true) {
    if (inNorway(raw.point)) {
      patch.geometry = [raw.point];
      patch.geometryType = "area";
      patch.center = raw.point;
      filled.add("geometry");
    } else warnings.push("Punktet er ikke i Norge; tegn prosjektet i kartet");
  }

  // A line or an area the research script drew from its `drawing`.
  if (raw.geometry !== undefined && raw.programme !== true && !draft.programme) {
    const points = Array.isArray(raw.geometry) ? raw.geometry : [];
    const shape = fold(String(raw.shape ?? ""));
    const type = ["line", "trasé", "trase", "linje"].includes(shape)
      ? "line"
      : ["area", "område", "omrade"].includes(shape)
        ? "area"
        : undefined;
    if (!type) warnings.push("Tegningen sier ikke om den er en trasé eller et område");
    else if (
      points.length < (type === "line" ? 2 : 3) ||
      points.length > 5000 ||
      // A cable abroad or a bridge to Sweden only begins here.
      !points.every(onEarth) ||
      !points.some((point) => inNorway(point))
    )
      warnings.push("Tegningen er ikke gyldig; tegn prosjektet i kartet");
    else {
      if (draft.geometry.length > 1) warnings.push("Erstatter tegningen prosjektet har");
      patch.geometry = points as Point[];
      patch.geometryType = type;
      patch.center = centroid(patch.geometry);
      filled.add("geometry");
    }
  } else if (raw.drawing !== undefined && raw.geometry === undefined && raw.point === undefined)
    warnings.push("Tegningen er ikke laget ennå; kjør research-skriptets check");

  // A new project only: a programme, made of sections.
  if (raw.programme === true && !draft.id) {
    patch.programme = true;
    patch.partOf = undefined;
  }
  // Other projects, by title or id.
  const find = (name: string) =>
    projects.find((project) => project.id === name) ??
    projects.find((project) => fold(project.title) === fold(name));
  const partOf = text(raw.partOf, 200);
  if (partOf && !patch.programme && !draft.programme) {
    const whole = find(partOf);
    if (whole?.programme && whole.id !== draft.id) {
      patch.partOf = whole.id;
      filled.add("partOf");
    } else if (whole)
      warnings.push(`«${whole.title}» er ikke et program`);
    else warnings.push(`Fant ikke programmet «${partOf}» på Planfri`);
  }
  // A programme's sections, in order: they replace what it lists.
  if (Array.isArray(raw.sections)) {
    if (!(patch.programme ?? draft.programme))
      warnings.push("Bare et program har delstrekninger");
    else {
      const sections: string[] = [];
      for (const value of raw.sections) {
        const name = text(value, 200);
        if (!name) continue;
        const section = find(name);
        if (!section) warnings.push(`Fant ikke prosjektet «${name}» på Planfri`);
        else if (section.programme || section.id === draft.id)
          warnings.push(`«${section.title}» kan ikke være en delstrekning`);
        else if (!sections.includes(section.id)) sections.push(section.id);
      }
      if (sections.length) {
        patch.sections = sections;
        filled.add("sections");
      }
    }
  }
  if (Array.isArray(raw.related)) {
    const related = new Set(draft.related);
    for (const value of raw.related) {
      const name = text(value, 200);
      if (!name) continue;
      const other = find(name);
      if (other && other.id !== draft.id) related.add(other.id);
      else if (!other) warnings.push(`Fant ikke prosjektet «${name}» på Planfri`);
    }
    if (related.size > (draft.related?.length ?? 0)) {
      patch.related = [...related];
      filled.add("related");
    }
  }

  if (raw.crossSections !== undefined) {
    const sections = readSections(raw.crossSections, draft.crossSections ?? [], (what) => warnings.push(what));
    if (sections.length) {
      patch.crossSections = sections;
      filled.add("crossSections");
    }
  }

  if (raw.mapDrawing !== undefined) {
    const drawing = readDrawing(raw.mapDrawing, draft.mapDrawing, patch.crossSections ?? draft.crossSections ?? [], (what) => warnings.push(what));
    if (JSON.stringify(drawing) !== JSON.stringify(draft.mapDrawing)) {
      patch.mapDrawing = drawing;
      filled.add("mapDrawing");
    }
  }

  if (!filled.size && !patch.programme)
    return { error: warnings[0] ?? "Teksten hadde ingenting å fylle ut" };
  const order: RawInputField[] = [
    "title",
    "categories",
    "place",
    "timeline",
    "description",
    "photos",
    "developer",
    "budget",
    "plans",
    "website",
    "partOf",
    "sections",
    "related",
    "crossSections",
    "mapDrawing",
    "geometry",
  ];
  return {
    patch,
    filled: order.filter((field) => filled.has(field)),
    warnings,
    ...(filled.has("geometry") && address && { address }),
  };
}
