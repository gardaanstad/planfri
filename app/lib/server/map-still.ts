/**
 * The map's still on the server (see lib/map-still.ts): the head script
 * that picks its picture, and the projects' dots and groups drawn over it,
 * as the map would group them at each zoom the pictures are drawn at.
 */
import { circleSize, groupsAt, ringOf } from "../../components/map-groups";
import { dotSizeAt } from "../../components/gl-map/sizes";
import { disc } from "../../components/project-paint";
import { drawnOf, statusStack } from "../../components/map-projects";
import { boxOf } from "../../components/map-view";
import { panelSizing } from "../../components/use-sidebar-mode";
import manifest from "../../components/map-still.json";
import { basemapBuilt } from "../basemap";
import { type ListProject, norwayBounds, statuses } from "../data";
import { mapViewKey, projectsHiddenKey, timeTravelKey, transitKey } from "../explore-state";
import { mobileQuery } from "../media";
import { type StillConfig, stillFraming, stillHead, type StillVariant } from "../map-still";

/** The pictures (scripts/map-still.ts writes the manifest). */
const variants = manifest.variants as StillVariant[];
const box = boxOf(norwayBounds);

function config(phone: boolean): StillConfig {
  return {
    box,
    phone,
    mobileQuery,
    basemap: basemapBuilt,
    off: [timeTravelKey, projectsHiddenKey, transitKey],
    viewKey: mapViewKey,
    panel: panelSizing,
    variants: variants.filter((variant) => variant.layout === (phone ? "phone" : "desktop")),
    ground: manifest.ground,
  };
}

const scripts = new Map<boolean, string>();
/**
 * The head script for a layout, written before the page's stylesheets
 * (server/render.tsx), which would hold up a script after them.
 */
export function stillScript(phone: boolean) {
  let script = scripts.get(phone);
  if (script === undefined) {
    const json = JSON.stringify(config(phone)).replaceAll("<", "\\u003c");
    script = `try{(${String(stillHead)})(${json},${String(stillFraming)})}catch{}`;
    scripts.set(phone, script);
  }
  return script;
}

const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
// Groups to a ten-thousandth of a pixel: the map rounds where they stand to
// whole pixels, and one a hundredth off might round the other way.
const px = (value: number) => `${Math.round(value * 10000) / 10000}px`;
const at = (value: number) => Math.round(value * 100) / 100;

/** What was last drawn for each layout, and for what. */
const last = new Map<boolean, { key: string; html: string }>();

/**
 * The projects as the map draws them at each of the layout's still's zooms:
 * their groups (circles and named pills, as map-project-layer.ts makes them)
 * and the dots of those in none (as map-projects.ts's layers draw them),
 * placed from Norway's centre. Each zoom's are shown by the head script's
 * rule for the zoom it picked. `version` names the projects as read (the
 * list's hash): the same again is drawn once.
 */
export function stillMarks(projects: ListProject[], phone: boolean, version: string) {
  const zooms = config(phone).variants.map((variant) => variant.zoom);
  if (!zooms.length) return "";
  const key = `${version}|${projects.length}`;
  const kept = last.get(phone);
  if (kept?.key === key) return kept.html;
  const drawn = projects.map(drawnOf);
  const order = new Map(drawn.map((entry, index) => [entry, index]));
  const centre: [number, number] = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
  const html = zooms
    .map((zoom) => {
      const scale = 2 ** zoom;
      const x = (world: number) => (world - centre[0]) * scale;
      const y = (world: number) => (world - centre[1]) * scale;
      const groups = groupsAt(zoom, { drawn, apart: () => false, step: 0.5, keepClear: null });
      const grouped = new Set(groups.flatMap((group) => group.members));
      // Dots by status, as the dots' layer sorts them, then as they came.
      const dots = drawn
        .filter((entry) => !grouped.has(entry) && zoom < entry.dotZoom)
        .sort(
          (a, b) =>
            statusStack[a.project.status] - statusStack[b.project.status] || order.get(a)! - order.get(b)!,
        )
        .map((entry) => {
          const [cx, cy] = [at(x(entry.anchor[0])), at(y(entry.anchor[1]))];
          const fade = entry.fade === 1 ? "" : String(entry.fade);
          // A disc of its status's colour on a rim of the map's ground, as project-paint.ts draws it.
          const { radius, rim } = disc[entry.project.status];
          const size = dotSizeAt(zoom);
          return `<circle cx="${cx}" cy="${cy}" r="${at((radius + rim / 2) * size)}" fill="${statuses[entry.project.status].color}" stroke-width="${at(rim * size)}"${fade && ` opacity="${fade}"`}/>`;
        })
        .join("");
      const pills = groups
        .map((group) => {
          const count = group.members.length;
          // Over the groups north of it, as the map stacks them.
          const lat = group.members.reduce((sum, entry) => sum + entry.project.center[0], 0) / count;
          const place = `--x:${px(x(group.at[0]))};--y:${px(y(group.at[1]))};z-index:${Math.round((90 - lat) * 100)};--ring:${ringOf(group.members.map((entry) => entry.project.status))}`;
          if (group.city)
            return `<span class="still-group is-named" style="${place}"><span><b>${escape(group.city)}</b><i>${count}</i></span></span>`;
          const size = circleSize(count);
          return `<span class="still-group" style="${place};width:${size}px;height:${size}px"><span>${count}</span></span>`;
        })
        .join("");
      return `<div data-still-zoom="${zoom}"><svg class="map-still-dots" width="1" height="1">${dots}</svg>${pills}</div>`;
    })
    .join("");
  last.set(phone, { key, html });
  return html;
}
