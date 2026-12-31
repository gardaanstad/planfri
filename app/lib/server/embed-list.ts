import "server-only";
import { createHash } from "node:crypto";
import type { Project } from "../data";
import { perList } from "../memo";
import { filterOpenData, parseOpenDataFilters } from "../open-data";
import { heldSnapshot, projectSnapshot, shortPoint } from "./project-snapshot";

/** What neither the embed's map nor its card reads of a project. */
const notEmbedded = [
  "images",
  "imageCredit",
  "imageDate",
  "imageSource",
  "descriptionSource",
  "website",
  "budgetEstimates",
  "yearEstimates",
  "crossSections",
  "mapDrawing",
  "recorded",
  "contributors",
  "related",
] as const satisfies (keyof Project)[];

/**
 * What an embed's map and card read of a project: its shape (rounded), its
 * standing and timeline; not its texts, photos, sources or history.
 */
export function embedded(project: Project): Project {
  const shown: Project = {
    ...project,
    image: "",
    description: "",
    developer: "",
    center: shortPoint(project.center),
    geometry: project.geometry.map(shortPoint),
    // Its steps without where their dates are from.
    timeline: project.timeline.map((step) => {
      const shown = { ...step };
      delete shown.source;
      return shown;
    }),
  };
  for (const key of notEmbedded) delete shown[key];
  return shown;
}

/** An embed's map's projects, as JSON too, and that JSON's hash. */
export type EmbedList = { projects: Project[]; json: string; hash: string };

/** The filters a list is narrowed by (`parseOpenDataFilters`), in one order. */
const filterNames = ["bbox", "id", "kategori", "q", "sted", "status"];
/** Those an embed's address asks for: what names its list, whatever else is in it. */
function filterKey(search: URLSearchParams) {
  return new URLSearchParams(
    filterNames.flatMap((name) => {
      const value = search.get(name);
      return value ? [[name, value]] : [];
    }),
  );
}

/** Each filter's list once per snapshot, the last asked for: this many bytes of them. */
const lists = perList<Project[], Map<string, EmbedList>>(() => new Map());
const keptBytes = 12 * 1024 * 1024;

function listOf(open: Project[], search: URLSearchParams): EmbedList {
  const key = filterKey(search);
  const held = lists(open);
  let list = held.get(key.toString());
  if (list) {
    // Used: to the end, last out.
    held.delete(key.toString());
    held.set(key.toString(), list);
  } else {
    // What the map draws: no posts either, and no programmes, as in the
    // explorer: their sections are drawn instead.
    const projects = filterOpenData(open, parseOpenDataFilters(key))
      .filter((project) => !project.programme)
      .map((project) => ({ ...embedded(project), updates: [] }));
    const json = JSON.stringify(projects);
    list = { projects, json, hash: createHash("sha1").update(json).digest("base64url").slice(0, 16) };
    held.set(key.toString(), list);
    let bytes = 0;
    for (const { json } of held.values()) bytes += json.length;
    for (const [oldest, { json }] of held) {
      if (bytes <= keptBytes || held.size === 1) break;
      held.delete(oldest);
      bytes -= json.length;
    }
  }
  return list;
}

/** The projects an embed's map shows for the filters its address asks for. */
export async function embedList(search: URLSearchParams) {
  return listOf((await projectSnapshot()).open(), search);
}

/**
 * The same, as the snapshot held has it, if its hash is `hash`: what never
 * changes once named, served without asking the database.
 */
export function heldEmbedList(search: URLSearchParams, hash: string | null) {
  const held = heldSnapshot();
  if (!held || !hash) return undefined;
  const list = listOf(held.open(), search);
  return list.hash === hash ? list : undefined;
}

/** Where an embed's list is read: the same for good, so browsers and the CDN keep it. */
export function embedListUrl(search: URLSearchParams, list: EmbedList) {
  const params = filterKey(search);
  params.set("v", list.hash);
  return `/api/embed?${params}`;
}
