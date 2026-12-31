import { dateTime, isPost, type ListProject, type Point } from "../data";
import { encodeList, encodePoints, roughScale, type WireList } from "../project-wire";

/**
 * The explorer's list in two parts, for a page that opens. The first is what
 * the map, the list, its filters and its search open with: a third of the
 * bytes, which a first visit's map waits for on its line. The rest (shapes
 * to the last point, older updates, ledes, galleries, credits, sources)
 * follows once the map is up, and is laid into the first by the browser
 * (`withRest` in lib/project-wire.ts), which then has the list as it is whole.
 */

/** What no row, dot or filter reads: an opened project's page and expanded cards do. */
const later = [
  "lede",
  "images",
  "imageCredit",
  "imageDate",
  "imageSource",
  "website",
  "budgetSource",
  "developerSource",
  "plansSource",
  "contributors",
] as const satisfies readonly (keyof ListProject)[];

/** How far a rough shape may stray from the drawn one, in metres: under a pixel until zoom 11. */
const stray = 30;
/** Shapes of fewer points go as they are. */
const fewPoints = 9;

/** The points a shape can't do without (Douglas–Peucker), its ends among them. */
export function roughShape(points: Point[], metres = stray): Point[] {
  if (points.length < 3) return points;
  const north = 111_320;
  const east = north * Math.cos((points[0][0] * Math.PI) / 180);
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const open: [number, number][] = [[0, points.length - 1]];
  while (open.length) {
    const [from, to] = open.pop()!;
    const [lat, lng] = points[from];
    const dx = (points[to][1] - lng) * east;
    const dy = (points[to][0] - lat) * north;
    const length = dx * dx + dy * dy;
    let far = metres;
    let at = -1;
    for (let i = from + 1; i < to; i++) {
      const x = (points[i][1] - lng) * east;
      const y = (points[i][0] - lat) * north;
      const t = length ? Math.max(0, Math.min(1, (x * dx + y * dy) / length)) : 0;
      const off = Math.hypot(x - t * dx, y - t * dy);
      if (off > far) [far, at] = [off, i];
    }
    if (at < 0) continue;
    keep[at] = 1;
    open.push([from, at], [at, to]);
  }
  return points.filter((_, i) => keep[i]);
}

/** The updates a row and its place in the list are read off: the two newest posts, and the first where nothing else says when it was added. */
function openingUpdates({ updates, created }: ListProject) {
  const posts = updates.filter(isPost).sort((a, b) => dateTime(b.date) - dateTime(a.date));
  const wanted = new Set(posts.slice(0, 2));
  if (!created && posts.length) wanted.add(posts[posts.length - 1]);
  return wanted.size === updates.length ? updates : updates.filter((update) => wanted.has(update));
}

/** The list's first part, as it travels, and the rest: what each project in it lacks. */
export function listInParts(list: ListProject[]): { first: WireList; rest: WireList } {
  const rest: Partial<ListProject>[] = [];
  const first = list.map((project) => {
    const lacks: Record<string, unknown> = {};
    const opening: Record<string, unknown> = { ...project };
    for (const key of later)
      if (project[key] !== undefined) {
        lacks[key] = project[key];
        delete opening[key];
      }
    const updates = openingUpdates(project);
    if (updates !== project.updates) {
      lacks.updates = project.updates;
      opening.updates = updates;
    }
    const { geometry, center } = project;
    if (geometry.length >= fewPoints) {
      const rough = roughShape(geometry);
      // An area stays one, and few points saved aren't worth sending it twice.
      const enough = rough.length >= (project.geometryType === "line" ? 2 : 4) && rough.length < geometry.length * 0.8;
      const text = enough ? encodePoints(rough, roughScale) : undefined;
      if (text !== undefined) {
        Object.assign(lacks, { center, geometry });
        Object.assign(opening, { geometry: [], rough: text });
      }
    }
    if (Object.keys(lacks).length) {
      rest.push({ id: project.id, ...lacks });
      opening.partial = true;
    }
    return opening as ListProject;
  });
  return { first: encodeList(first), rest: encodeList(rest as ListProject[]) };
}
