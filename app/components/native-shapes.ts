/**
 * What a project is on the map: a road, a railway or a street as wide as
 * the map draws its own. On something that's there already (a street done
 * up, track that's in use), the thing itself is the map's, in its ink, and
 * the project is the outline round it, in its status's colour. Where there's
 * nothing yet it's the road or the line itself, in that colour.
 *
 * Widths are ladders by the app's zoom, in CSS pixels.
 */
import type { ListProject, Status } from "../lib/data";
import { transportMode } from "../lib/categories";
import { ladderAt, type TransitLadder, type TransitMode } from "../lib/transit";
import { outlineGap, outlineWidth, strandWidth } from "./gl-map/transit/look";
import { type RoadClass, roadWidths } from "./road-widths";

const zooms = [5, 7, 8, 9, 10, 11, 12, 13, 14, 15, 15.5, 16, 17, 18, 19, 20];
const ladder = (at: (zoom: number) => number): TransitLadder => zooms.map((zoom) => [zoom, at(zoom)]);

/** What a line is of: rails, a road or a street, or something the map has none of its own of (a power line, a sewer). */
export type LineOf = { is: "rail"; mode: TransitMode } | { is: "road"; of: RoadClass } | { is: "other" };

/** Which of the map's lines a project's is. A road's class is read off its number, as signs have it; a cycle route or a street done up is a street. */
export function lineOf({ title, categories }: Pick<ListProject, "title" | "categories">): LineOf {
  if (transportMode(categories) === "rail") return { is: "rail", mode: categories.includes("T-bane") ? "metro" : categories.includes("Sporvei") ? "tram" : "rail" };
  if (/(^|\s)E ?\d/.test(title)) return { is: "road", of: "main" };
  if (/(^|\s)(rv|riksvei|ring) ?\.? ?\d/i.test(title)) return { is: "road", of: "primary" };
  if (categories.includes("Vei")) return { is: "road", of: "secondary" };
  if (["Sykkel og gange", "Byrom og park", "Kollektiv", "Byutvikling"].some((category) => categories.includes(category as never))) return { is: "road", of: "minor" };
  return { is: "other" };
}

/**
 * Whether a project's line runs along something the map has: all that's
 * finished, a street (they're done up, seldom laid), and a road or a tramway
 * its title says is renewed or names by its street. Else it's new ground.
 */
export function isAlongExisting(project: Pick<ListProject, "title" | "categories" | "status">): boolean {
  if (project.status === "completed") return true;
  const line = lineOf(project);
  if (line.is === "road" && line.of === "minor") return true;
  if (/oppgradering|opprust|fornying|rehabiliter|tilpasning|kapasitetsøkning/i.test(project.title)) return true;
  if (line.is === "road" && line.of !== "secondary") return /(^|\s)ring ?\d/i.test(project.title);
  return line.is !== "other" && !/(^|\s)fv\b/i.test(project.title) && /(gate|gata|veien|vegen)\b/i.test(project.title);
}

/** Whether a project's a road or a street that's there, or the tramway in one, outlined on the map: close in it's that street that's outlined, as wide as it is (`tracing` in lib/street-replaced.ts). */
export const isOnStreet = (project: Pick<ListProject, "title" | "categories" | "status">) => {
  const line = lineOf(project);
  return project.status !== "proposed" && (line.is === "road" || (line.is === "rail" && line.mode === "tram")) && isAlongExisting(project);
};

/** How much firmer an outline is than a finished project's: what's being built is what the map is about. */
const weight: Record<Status, number> = { proposed: 0.85, planned: 1.15, construction: 1.55, completed: 1 };
/** Open or under the pointer. */
const raised = 1.3;

/** How a line is drawn: what's in it, how far its outline's two lines are apart inside, and how wide the outline is outside. */
export type NativeLine = Record<"core" | "inside" | "outside", [zoom: number, width: number][]>;

const made = new Map<string, NativeLine>();
export function nativeLine(of: Exclude<LineOf, { is: "other" }>, status: Status, emphasized: boolean): NativeLine {
  const key = `${of.is} ${of.is === "rail" ? of.mode : of.of} ${status} ${emphasized}`;
  let line = made.get(key);
  if (!line) {
    const edge = (zoom: number) => ladderAt(outlineWidth, zoom) * weight[status] * (emphasized ? raised : 1);
    // The base map's zooms are MapLibre's, one less than the app's.
    const road = of.is === "road" ? roadWidths.map(([zoom, widths]): [number, number] => [zoom + 1, widths[of.of]]) : [];
    const core = (zoom: number) => (of.is === "rail" ? strandWidth("rest", of.mode, zoom) : Math.max(0.9, ladderAt(road, zoom) - 1));
    line = { core: [], inside: [], outside: [] };
    for (const zoom of zooms) {
      const own = core(zoom);
      // A railway's outline stands a little off it; a road's is its own two lines.
      const inside = own + (of.is === "rail" ? 2 * ladderAt(outlineGap, zoom) : 0);
      line.core.push([zoom, own]);
      line.inside.push([zoom, inside]);
      line.outside.push([zoom, inside + 2 * edge(zoom)]);
    }
    made.set(key, line);
  }
  return line;
}

/** How wide a new road's or railway's own line is: as the map's own, no thinner than can be told from one, and no wider than leaves the streets under it to be seen. */
const lines = new Map<string, TransitLadder>();
export function newLine(of: LineOf, emphasized: boolean): TransitLadder {
  const key = `${of.is === "rail" ? of.mode : of.is === "road" ? of.of : ""} ${emphasized}`;
  let line = lines.get(key);
  if (!line) {
    const own = of.is === "other" ? null : nativeLine(of, "planned", false).core;
    lines.set(key, (line = ladder((zoom) => (own ? Math.max(1.8, Math.min(9, ladderAt(own, zoom))) : 2.4) + (emphasized ? 1.4 : 0))));
  }
  return line;
}

/** What a project's name is written in, in each tone: its status's ink for text (globals.css's `status-*-ink`). */
export const statusInk: Record<"light" | "dark", Record<Status, string>> = {
  light: { proposed: "#646d68", planned: "#596999", construction: "#8a5e1e", completed: "#39745f" },
  dark: { proposed: "#b0b7b3", planned: "#a3b0dd", construction: "#e3b062", completed: "#7cc0a5" },
};

/** An area's or a plain line's outline. */
const edges = new Map<string, TransitLadder>();
export function outlineOf(status: Status, emphasized: boolean): TransitLadder {
  const key = `${status} ${emphasized}`;
  let edge = edges.get(key);
  if (!edge) edges.set(key, (edge = ladder((zoom) => ladderAt(outlineWidth, zoom) * weight[status] * 1.15 * (emphasized ? raised : 1))));
  return edge;
}
