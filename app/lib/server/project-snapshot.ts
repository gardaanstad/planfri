import "server-only";
import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { checkSilence, developerLogo, project } from "../db/schema";
import { withSlug } from "../db/slugs";
import type { ListProject, Point, Project, Recorded } from "../data";
import { projectDeveloperSlug } from "../developers";
import { listProject } from "../list-project";
import type { CheckId } from "../project-checks";
import { isAsked } from "../project-question";
import { decodeList, encodeList, type ListChanges, type WireList } from "../project-wire";
import { withProgrammes } from "../programmes";
import { listInParts } from "./list-parts";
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
 * Every project, read once and kept until it changes: the explorer's every
 * page and poll, and the open data, places, categories, sitemap and agents'
 * pages all read the whole table. A read takes some 17 ms, nearly all of it
 * making the forms below; the queries 3.
 *
 * One server owns the database (docs/hosting.md), so it knows what it
 * writes: `projectsWritten` after a project's save or deletion, an
 * approved suggestion, which credits its member, or an issue in Ettersyn
 * found right, which its record says. Anything else that writes
 * the file (a migration, `sqlite3` over `fly ssh`, `db:sample` beside a dev
 * server) does so on a connection of its own, which `PRAGMA data_version`
 * shows: asked on every read of the snapshot, for some 0.03 ms. Litestream
 * writes its own table after each checkpoint it makes, which shows the same
 * way: after writes, the snapshot is read again about once a minute,
 * finding the same projects (the same hash, so nothing is told). What this
 * server writes that changes credits without a revision (an account
 * renamed or deleted) shows once the snapshot is `maxAge` old.
 */
export type ProjectSnapshot = {
  /** As stored. */
  rows: StoredProject[];
  /** As a project's panel reads them: credited, coordinates shortened. */
  projects: Project[];
  /**
   * As the explorer's list, map and filters read them: `projects` without
   * what only a project's own page reads (see `lib/list-project.ts`), each
   * with its developer's logo.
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
/** How many lists from before are kept: some hundred kilobytes each. */
const earlierKept = 8;
/** And of how many what each project was, which tells what's changed since: some ten kilobytes each. */
const signedKept = 100;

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

/** Changes when another connection commits to the file; never for this one's. */
const dataVersion = () => sql<{ data_version: number }>`pragma data_version`;

type Held = ProjectSnapshot & { version: number; readAt: number };
// On globalThis: in development, modules evaluated again share it.
const store = globalThis as typeof globalThis & {
  planfriProjects?: {
    held?: Held;
    reading?: { since: number; snapshot: Promise<Held> };
    /** When this server last wrote projects. */
    writtenAt?: number;
    /** The lists held before (`wireJson`), by hash, the latest last. */
    earlier?: Map<string, string>;
    /** Each project's form (`signatures`) in the lists before, by hash, the latest last. */
    signed?: Map<string, Map<string, string>>;
  };
};
const state = (store.planfriProjects ??= {});

/**
 * After this server has written projects (and their revisions), or
 * developers' logos: the next read reads them anew. Where something listens
 * for changes (the CDN's purges, open pages), that read is now: it tells
 * them, if they changed.
 */
export function projectsWritten() {
  state.writtenAt = performance.now();
  if (listening())
    void projectSnapshot().catch((error) => console.error("Reading the projects after a write failed:", error));
}

/** When each project was last looked over, and its settled questions (see `Project.looked`). */
function lookedOver(rows: (typeof checkSilence.$inferSelect)[]) {
  const looked = new Map<string, NonNullable<Project["looked"]>>();
  for (const row of rows) {
    const check = row.check as CheckId;
    const held = looked.get(row.projectId) ?? {};
    // "Nothing new" looked into and found right: what it says still holds.
    if (check === "stale") held.at = row.createdAt.toISOString();
    else if (isAsked(check)) (held.settled ??= []).push({ check, fingerprint: row.fingerprint });
    else continue;
    looked.set(row.projectId, held);
  }
  return looked;
}

async function read(): Promise<Held> {
  const db = getDb();
  const readAt = performance.now();
  // One transaction: the version names what the rows hold.
  const [{ data_version: version }, rows, credited, logoRows, silences] = await db.batch([
    db.get<{ data_version: number }>(dataVersion()),
    db
      .select({ data: project.data, recorded: project.recorded, slug: project.slug })
      .from(project),
    creditRows(),
    db.select({ slug: developerLogo.slug, logo: developerLogo.logo }).from(developerLogo),
    db.select().from(checkSilence),
  ]);
  const looked = lookedOver(silences);
  const logos = new Map(logoRows.map((row) => [row.slug, row.logo]));
  const credits = creditsFrom(credited);
  const projects = rows.map((row) => {
    // Drift as stored with the project: never a scan of its revisions.
    const item = withSlug(
      withRecorded(credit(shortCoordinates(row.data), credits), row.recorded),
      row.slug,
    );
    const over = looked.get(item.id);
    return over ? { ...item, looked: over } : item;
  });
  const records = new Map(
    projects.map((item) => {
      const json = JSON.stringify(item);
      // Short: every project in every list carries it.
      const rev = createHash("sha1").update(json).digest("base64url").slice(0, 10);
      return [item.id, { project: item, json, rev }];
    }),
  );
  const list = projects.map((item) =>
    listProject(item, records.get(item.id)!.rev, logos.get(projectDeveloperSlug(item) ?? "")),
  );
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
      if (before && before.hash !== next.hash) {
        const earlier = (state.earlier ??= new Map());
        earlier.delete(before.hash);
        earlier.set(before.hash, before.wireJson);
        if (earlier.size > earlierKept) earlier.delete(earlier.keys().next().value!);
        const signed = (state.signed ??= new Map());
        signed.delete(before.hash);
        signed.set(before.hash, signatures(before.list));
        if (signed.size > signedKept) signed.delete(signed.keys().next().value!);
        changed({
          kind: "projects",
          ids: next.projects.map((item) => item.id).filter((id) => before.record(id)?.rev !== next.record(id)?.rev),
        });
      }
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
 * The list a hash names (`wireJson`), if it was the one held a little while
 * ago. A page rendered just before a project was saved asks for the list it
 * was rendered with: hydrated with a newer one, its text wouldn't match, and
 * React would throw away the server's HTML and render the page anew.
 */
export function earlierList(hash: string): string | undefined {
  return state.earlier?.get(hash);
}

/** What tells each project's list form from another of it, by id, in the list's order. */
const signatures = (list: ListProject[]) => new Map(list.map(({ id, rev, developerLogo }) => [id, `${rev} ${developerLogo ?? ""}`]));

const partsMade = new Map<string, { first: string; rest: string }>();
/** The list a hash names in its two parts (lib/server/list-parts.ts), as JSON, if it's held or was a little while ago. */
export function listParts(hash: string) {
  let parts = partsMade.get(hash);
  if (parts) return parts;
  const earlier = state.held?.hash === hash ? undefined : earlierList(hash);
  const list = state.held?.hash === hash ? state.held.list : earlier && decodeList(JSON.parse(earlier) as WireList);
  if (!list) return undefined;
  const { first, rest } = listInParts(list);
  partsMade.set(hash, (parts = { first: JSON.stringify(first), rest: JSON.stringify(rest) }));
  if (partsMade.size > 2) partsMade.delete(partsMade.keys().next().value!);
  return parts;
}

/** What a snapshot's list has that the one `since` names hadn't; all of it, where that one isn't known. */
export function listChanges({ list, wire }: ProjectSnapshot, since: string): ListChanges {
  const before = state.signed?.get(since);
  if (!before) return { projects: wire, all: true };
  const now = signatures(list);
  const ids = [...now.keys()];
  const known = [...before.keys()];
  const moved = ids.length !== known.length || ids.some((id, i) => id !== known[i]);
  return { projects: encodeList(list.filter(({ id }) => before.get(id) !== now.get(id))), ...(moved && { order: ids }) };
}

/**
 * The projects as the database holds them now: the snapshot held, unless
 * this server wrote projects since it was read, another connection wrote
 * to the file, or it's `maxAge` old.
 */
export async function projectSnapshot(): Promise<ProjectSnapshot> {
  const since = performance.now();
  const held = state.held;
  if (!held) return readFrom(since);
  // Any read begun since a write, or since this one grew old, will do.
  const written = state.writtenAt ?? 0;
  if (held.readAt <= written) return readFrom(written);
  if (since - held.readAt > maxAge) return readFrom(held.readAt + maxAge);
  const [{ data_version: version }] = await getDb().all<{ data_version: number }>(dataVersion());
  if (version !== held.version) return readFrom(since);
  return held;
}
