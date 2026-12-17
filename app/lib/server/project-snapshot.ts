import "server-only";
import { createHash } from "node:crypto";
import { waitUntil } from "@vercel/functions";
import { sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { project, projectRevision } from "../db/schema";
import { withSlug } from "../db/slugs";
import type { ListProject, Point, Project, Recorded } from "../data";
import { listProject } from "../list-project";
import { encodeList, type WireList } from "../project-wire";
import { withProgrammes } from "../programmes";
import { credit, creditRows, creditsFrom } from "./credits";
import { withRecorded } from "./revisions";
import { changed, listening } from "./changes";

/** A project row as stored. */
export type StoredProject = {
  data: Project;
  recorded: Recorded | null;
  slug: string | null;
};

/**
 * Every project, read once per process and kept until it changes: the
 * explorer's every page and poll, and the open data, places, categories,
 * sitemap and agents' pages all read the whole table.
 *
 * `version` is the newest project revision's rowid. Every change to a
 * project row writes a revision in the same batch (`saveProject`,
 * `deleteProject`, and an approved suggestion through `saveProject`, which
 * also records what credits the member), so a request that finds the
 * version where the snapshot has it holds what the database holds. Credits
 * also follow accounts renamed or deleted, which write no revision: a
 * snapshot is read again once it's `maxAge` old whatever the version says,
 * in the background, the request that finds it so answered from it as it
 * stands (a whole read took some 700 ms on Vercel, and on a quiet site the
 * first visitor after five minutes waited for it). Scripts that write
 * projects without a revision (migrations, samples) show by then too.
 */
export type ProjectSnapshot = {
  version: number;
  /** As stored. */
  rows: StoredProject[];
  /** As a project's panel reads them: credited, coordinates shortened. */
  projects: Project[];
  /**
   * As the explorer's list, map and filters read them: `projects` without
   * what only a project's own page reads (see `lib/list-project.ts`).
   */
  list: ListProject[];
  /** `list` as JSON, as `/api/community` answers readers other than the explorer. */
  projectsJson: () => string;
  /**
   * `list` as it travels to the explorer (see `lib/project-wire.ts`), as
   * JSON, and that JSON's hash: what names it at `/api/projects?v=` and in
   * the community read's tag.
   */
  wire: WireList;
  wireJson: string;
  hash: string;
  /**
   * One of `projects`, as JSON too, and the `rev` its list form names: a
   * project's full record. None if it's not there.
   */
  record: (id: string) => { project: Project; json: string; rev: string } | undefined;
  /** As the open data reads them: programmes standing off their sections. */
  open: () => Project[];
  /** One project in the open data's form; none if it's not there. */
  openProject: (id: string) => Project | undefined;
};

const maxAge = 5 * 60_000;

/** Degrees to six decimals, about 10 cm: past what the map can show. */
const degrees = (value: number) => Math.round(value * 1e6) / 1e6;
export const shortPoint = ([lat, lng]: Point): Point => [degrees(lat), degrees(lng)];

/**
 * A project with its coordinates rounded: drawn shapes are stored to the
 * last bit, and every page's first HTML carries every project's shape.
 */
function shortCoordinates(data: Project): Project {
  return {
    ...data,
    center: shortPoint(data.center),
    geometry: data.geometry.map(shortPoint),
  };
}

const versionQuery = () =>
  getDb()
    .select({ version: sql<number>`coalesce(max(rowid), 0)` })
    .from(projectRevision);

/**
 * How long one ask of the version answers for: a page's reads, started
 * together, and the requests that follow it (the page's list, a project's
 * record as it's pointed at) share one query. What this process writes
 * shows at once (`projectsWritten`); another instance's within this time.
 */
const versionWindow = 1000;
let asked: { at: number; version: Promise<number> } | undefined;
function currentVersion() {
  const now = performance.now();
  if (!asked || now - asked.at > versionWindow) {
    const version = versionQuery().then(([row]) => row.version);
    const entry = { at: now, version };
    asked = entry;
    version.catch(() => {
      if (asked === entry) asked = undefined;
    });
  }
  return asked.version;
}

/**
 * After this process has written projects (and their revisions): the next
 * read asks the version again, whatever it asked a moment ago.
 */
export function projectsWritten() {
  asked = undefined;
  // Where something listens for changes (a persistent server's CDN and
  // open pages), read them now: the read tells it, if they changed.
  if (listening()) void projectSnapshot().catch(() => {});
}

type Held = ProjectSnapshot & { readAt: number };
// On globalThis: in development, modules evaluated again share it.
const store = globalThis as typeof globalThis & {
  planfriProjects?: {
    held?: Held;
    reading?: { since: number; snapshot: Promise<Held> };
  };
};
const state = (store.planfriProjects ??= {});

async function read(): Promise<Held> {
  const db = getDb();
  const readAt = performance.now();
  // One batch, one transaction: the version names what the rows hold.
  const [[{ version }], rows, credited] = await db.batch([
    versionQuery(),
    db
      .select({ data: project.data, recorded: project.recorded, slug: project.slug })
      .from(project),
    creditRows(),
  ]);
  const credits = creditsFrom(credited);
  const projects = rows.map((row) =>
    // Drift as stored with the project: never a scan of its revisions.
    withSlug(
      withRecorded(credit(shortCoordinates(row.data), credits), row.recorded),
      row.slug,
    ),
  );
  const records = new Map(
    projects.map((item) => {
      const json = JSON.stringify(item);
      // Short: every project in every list carries it.
      const rev = createHash("sha1").update(json).digest("base64url").slice(0, 10);
      return [item.id, { project: item, json, rev }];
    }),
  );
  const list = projects.map((item) => listProject(item, records.get(item.id)!.rev));
  const wire = encodeList(list);
  const wireJson = JSON.stringify(wire);
  let projectsJson: string | undefined;
  let open: Project[] | undefined;
  let openById: Map<string, Project> | undefined;
  const readOpen = () =>
    (open ??= withProgrammes(
      rows.map((row) => withSlug(withRecorded(row.data, row.recorded), row.slug)),
    ));
  return {
    version,
    rows,
    projects,
    list,
    projectsJson: () => (projectsJson ??= JSON.stringify(list)),
    wire,
    wireJson,
    // Short: it's in every page's address for the list.
    hash: createHash("sha1").update(wireJson).digest("base64url").slice(0, 16),
    record: (id) => records.get(id),
    open: readOpen,
    openProject: (id) =>
      (openById ??= new Map(readOpen().map((item) => [item.id, item]))).get(id),
    readAt,
  };
}

/** Reads the projects, or joins a read that began after `since`. */
function readFrom(since: number) {
  const reading = state.reading;
  if (reading && reading.since >= since) return reading.snapshot;
  const started = performance.now();
  const snapshot = read().then((next) => {
    if (!state.held || next.readAt > state.held.readAt) {
      const before = state.held;
      state.held = next;
      // What's shown changed: by this process or another, or credits renamed.
      if (before && before.hash !== next.hash)
        changed({
          kind: "projects",
          ids: next.projects.map((item) => item.id).filter((id) => before.record(id)?.rev !== next.record(id)?.rev),
        });
    }
    return next;
  });
  const entry = { since: started, snapshot };
  state.reading = entry;
  void snapshot
    .finally(() => {
      if (state.reading === entry) state.reading = undefined;
    })
    .catch(() => {});
  return snapshot;
}

/**
 * The snapshot held, however old: for what never changes once named, such
 * as the list a hash names, which it serves without asking the database if
 * it's the one held.
 */
export function heldSnapshot(): ProjectSnapshot | undefined {
  return state.held;
}

/**
 * The projects as the database holds them now: the snapshot held, if the
 * version still names it, for one small query; else read anew. One held
 * past `maxAge` is read again behind the request, which it still answers.
 */
export async function projectSnapshot(): Promise<ProjectSnapshot> {
  const since = performance.now();
  const held = state.held;
  if (!held) return readFrom(since);
  const version = await currentVersion();
  // Another instance changed them. A read that began before the version
  // was asked may predate the change; one after can't.
  if (version !== held.version) return readFrom(since);
  if (since - held.readAt > maxAge && !state.reading) {
    // Kept alive past the response on Vercel; a failure waits for the next request.
    const reading = readFrom(since).catch(() => {});
    waitUntil(reading);
  }
  return held;
}
