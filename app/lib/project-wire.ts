/**
 * The explorer's list of projects as it travels, from `/api/projects?v=`
 * (see `app/api/projects/route.ts`): in columns, each key's values one after
 * another, its name said once; its lists of records (updates, steps) in
 * columns of their own. Like values side by side pack into an eighth fewer
 * bytes than project by project, and the browser reads them in half the
 * time: the explorer's page waits for both before it hydrates. Read back
 * once, where it arrives (`decodeList`), so the rest of the app sees the
 * same projects, their keys in the same order each time (the provider
 * compares projects as JSON).
 *
 * A project's center and shape go as one short string, `g`: millionths of a
 * degree (the snapshot rounds them so, about 10 cm), each point the change
 * from where the two before it were heading, zigzagged and written five
 * bits to a letter of base64url, the sixth bit saying more follow: Google's
 * polyline encoding, in letters that need no escaping.
 *
 * With them goes which kommune and county each center lies in (`in`), which
 * the server has worked out from their outlines: some hundreds of points
 * against some hundreds of outlines, as the page hydrates.
 */
import type { ListProject, Point } from "./data";
import { knowLocated, locate } from "./places";

/** Records in columns: every key some record has, the runs of keys they have (by number), each record's run, and each key's values, of those that have it. */
type Table = [keys: string[], runs: number[][], rows: number[], columns: Column[]];
/** A key's values; lists of records, as how many each has and a table of them all. */
type Column = unknown[] | { of: number[]; in: Table };

/** What `/api/projects?v=` answers: the projects, `g` (their center, then their shape's points) in `center` and `geometry`'s place. */
export type WireList = Table;

const digits = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const values = new Int8Array(128).fill(-1);
for (let i = 0; i < digits.length; i++) values[digits.charCodeAt(i)] = i;
/** A rough shape's (lib/server/list-parts.ts) are to the ten thousandth of a degree, some 10 m. */
export const roughScale = 1e4;

function writeNumber(value: number) {
  let rest = value < 0 ? ~(value << 1) : value << 1;
  let out = "";
  while (rest >= 32) {
    out += digits[(rest & 31) | 32];
    rest >>>= 5;
  }
  return out + digits[rest];
}

/** Points as a string; undefined if one isn't a coordinate. The first two (a project's center, and its shape's start) say nothing of where the next lies. */
export function encodePoints(points: Point[], scale = 1e6): string | undefined {
  let out = "";
  let lat = 0;
  let lng = 0;
  let dLat = 0;
  let dLng = 0;
  for (const [i, point] of points.entries()) {
    const a = Math.round(point[0] * scale);
    const b = Math.round(point[1] * scale);
    // Within what 32-bit arithmetic holds of a turn between three points
    // (any coordinate is; NaN isn't).
    if (!(Math.abs(a) <= 2.5e8 && Math.abs(b) <= 2.5e8)) return undefined;
    out += writeNumber(a - lat - dLat) + writeNumber(b - lng - dLng);
    dLat = i > 1 ? a - lat : 0;
    dLng = i > 1 ? b - lng : 0;
    lat = a;
    lng = b;
  }
  return out;
}

export function decodePoints(text: string, scale = 1e6): Point[] {
  const points: Point[] = [];
  let at = 0;
  const read = () => {
    let value = 0;
    let shift = 0;
    let digit;
    do {
      digit = values[text.charCodeAt(at++)];
      value |= (digit & 31) << shift;
      shift += 5;
    } while (digit & 32);
    return value & 1 ? ~(value >>> 1) : value >>> 1;
  };
  let lat = 0;
  let lng = 0;
  let dLat = 0;
  let dLng = 0;
  while (at < text.length) {
    const a = lat + dLat + read();
    const b = lng + dLng + read();
    dLat = points.length > 1 ? a - lat : 0;
    dLng = points.length > 1 ? b - lng : 0;
    lat = a;
    lng = b;
    points.push([lat / scale, lng / scale]);
  }
  return points;
}

type Row = Record<string, unknown>;
const isRow = (value: unknown): value is Row => typeof value === "object" && value !== null && !Array.isArray(value);

function encodeTable(records: Row[]): Table {
  const keys = new Map<string, number>();
  const runs = new Map<string, number>();
  const columns: unknown[][] = [];
  const rows = records.map((record) => {
    const run: number[] = [];
    for (const [key, value] of Object.entries(record)) {
      // As JSON leaves it out.
      if (value === undefined) continue;
      let at = keys.get(key);
      if (at === undefined) {
        keys.set(key, (at = columns.length));
        columns.push([]);
      }
      run.push(at);
      columns[at].push(value);
    }
    const name = JSON.stringify(run);
    if (!runs.has(name)) runs.set(name, runs.size);
    return runs.get(name)!;
  });
  return [
    [...keys.keys()],
    [...runs.keys()].map((name) => JSON.parse(name) as number[]),
    rows,
    columns.map((column): Column => {
      const lists = column.every(Array.isArray) ? (column as unknown[][]) : [];
      const all = lists.flat();
      return all.length && all.every(isRow) ? { of: lists.map((list) => list.length), in: encodeTable(all) } : column;
    }),
  ];
}

/** A table's records; the values of `g` (and of `rough`, a rough shape, after it) are laid in its place, each a record of its own, and those of `in`, `g`'s own, left out. */
function decodeTable([keys, runs, rows, columns]: Table, list = false): Row[] {
  const read = columns.map((column) => {
    if (Array.isArray(column)) return column;
    const all = decodeTable(column.in);
    let from = 0;
    return column.of.map((count) => all.slice(from, (from += count)));
  });
  const next = keys.map(() => 0);
  return rows.map((run) => {
    const record: Row = {};
    for (const at of runs[run]) {
      const value = read[at][next[at]++];
      if (list && (keys[at] === "g" || keys[at] === "rough")) Object.assign(record, value);
      else if (!list || keys[at] !== "in") record[keys[at]] = value;
    }
    return record;
  });
}

/** Lists already read back, and those a server encoded, by their wire form. */
const read = new WeakMap<WireList, ListProject[]>();

export function encodeList(list: ListProject[]): WireList {
  const wire = encodeTable(
    list.map((project): Row => {
      // The list's rest (lib/server/list-parts.ts) has only the shapes its first part had roughly.
      const g = project.center && encodePoints([project.center, ...project.geometry]);
      if (g === undefined) return project;
      const { kommune, county } = locate(project.center);
      const sent: Row = {};
      for (const [key, value] of Object.entries(project))
        if (key === "center") Object.assign(sent, { g, in: `${kommune ?? ""}|${county ?? ""}` });
        else if (key !== "geometry") sent[key] = value;
      return sent;
    }),
  );
  // Rendering with it on the server reads `list` itself.
  read.set(wire, list);
  return wire;
}

/** The projects as the app reads them; the same array for the same list. */
export function decodeList(wire: WireList): ListProject[] {
  let list = read.get(wire);
  if (!list) {
    const [keys, runs, rows, columns] = wire;
    const shapes = columns.map((column, at): Column =>
      keys[at] === "g"
        ? (column as string[]).map((g) => {
            const geometry = decodePoints(g);
            return { center: geometry.shift(), geometry };
          })
        : keys[at] === "rough"
          ? (column as string[]).map((text) => ({ geometry: decodePoints(text, roughScale) }))
          : column,
    );
    list = decodeTable([keys, runs, rows, shapes], true) as unknown as ListProject[];
    // As many as there are shapes, in the same order.
    const [centers, places] = ["g", "in"].map((key) => shapes[keys.indexOf(key)] as unknown[] | undefined);
    places?.forEach((names, i) => {
      const [kommune, county] = (names as string).split("|");
      knowLocated((centers![i] as { center: Point }).center, { ...(kommune && { kommune }), ...(county && { county }) });
    });
    read.set(wire, list);
  }
  return list;
}

/**
 * Where the list a hash names is read: the same for good, so browsers and
 * the CDN keep it (see `app/api/projects/route.ts`). The ending says which
 * form: a page opened before this one was asks without it, and is answered
 * the projects as they are, which it reads too.
 */
export const listForm = ".2";
export const listUrl = (hash: string) => `/api/projects?v=${encodeURIComponent(hash)}${listForm}`;

/**
 * The list in two parts, for a page that opens (lib/server/list-parts.ts):
 * what it opens with, and the rest, by project.
 */
export const firstPartUrl = (hash: string) => `${listUrl(hash)}&part=first`;
export const restUrl = (hash: string) => `${listUrl(hash)}&part=rest`;
/** What the list a hash names has that another hadn't, for a page that holds that one. */
export const changesUrl = (hash: string, since: string) => `${listUrl(hash)}&since=${encodeURIComponent(since)}`;
/**
 * `changesUrl`'s answer: the projects changed or new, whole, and where some
 * came or went, all their ids in order. All of them, where the server no
 * longer knows the list held.
 */
export type ListChanges = { projects: WireList; order?: string[]; all?: true };

/** Whether two forms of a project are of the same record: `rev` names all of it but its developer's logo. */
const sameRecord = (a: ListProject, b: ListProject) =>
  a.rev !== undefined || b.rev !== undefined
    ? a.rev === b.rev && a.developerLogo === b.developerLogo
    : JSON.stringify(a) === JSON.stringify(b);

/** `next`, with each project held as it is kept by reference, and `held` itself if all are. */
export function keepHeld(held: ListProject[], next: ListProject[]): ListProject[] {
  const byId = new Map(held.map((project) => [project.id, project]));
  let changed = held.length !== next.length;
  const kept = next.map((project, index) => {
    const own = byId.get(project.id);
    // One held in part gives way to it whole; one held whole, never to a part.
    const keep = own && sameRecord(own, project) && (!own.partial || !!project.partial);
    if (!keep || held[index] !== own) changed = true;
    return keep ? own : project;
  });
  return changed ? kept : held;
}

/** The list's first part with its rest laid in. One changed since it came is whole already. */
export function withRest(held: ListProject[], rest: ListProject[]): ListProject[] {
  const byId = new Map(rest.map((project) => [project.id, project]));
  return held.map((project) => {
    if (!project.partial) return project;
    const whole = { ...project, ...byId.get(project.id) };
    delete whole.partial;
    return whole;
  });
}

/** The first part made whole from a list read whole, maybe a newer one: what's held of it that isn't in part stands. */
export function wholeOf(held: ListProject[], list: ListProject[]): ListProject[] {
  const byId = new Map(list.map((project) => [project.id, project]));
  return held.map((project) => (project.partial ? (byId.get(project.id) ?? project) : project));
}

/** Whether changes name a project that neither they nor the list held have. */
export function lacks(held: ListProject[], { projects, order }: ListChanges) {
  if (!order) return false;
  const known = new Set([...held, ...decodeList(projects)].map(({ id }) => id));
  return order.some((id) => !known.has(id));
}

/** The list held with what's changed laid in. */
export function withChanges(held: ListProject[], { projects, order, all }: ListChanges): ListProject[] {
  const changed = decodeList(projects);
  if (all) return keepHeld(held, changed);
  const byId = new Map([...held, ...changed].map((project) => [project.id, project]));
  return keepHeld(held, (order ?? held.map(({ id }) => id)).flatMap((id) => byId.get(id) ?? []));
}
