/**
 * The map's still: a picture of the map's first view of Norway, drawn ahead
 * of time (scripts/map-still.ts), with the projects' dots and groups set
 * over it by the server. It shows from the page's first paint, long before
 * the map's code and tiles are in, and the map draws over it once it has
 * drawn the same view itself (project-map.tsx).
 *
 * A script in the page's head (`stillHead`, before the stylesheets, so the
 * picture is asked for as the page comes in) frames Norway for the window
 * as the map will (`stillFraming`), picks the picture drawn at that zoom
 * for the theme and pixel density, and marks <html>:
 *
 *   data-still="<zoom>"    the still shows; the map's canvas is hidden
 *   data-still-at="x,y"    where Norway's centre lies on screen
 *   data-still-tone        the base map's tone
 *   data-still-live        the map's own groups are up (the still's hide)
 *   data-still-done        the map has drawn its view: its canvas fades in
 *
 * Nowhere else: a view of its own (a link's, the last one left, a project's
 * page), another layout than the server drew, the transit layer or
 * Tidsreise on, or a window the pictures don't cover all open the map as
 * before.
 */
import { useSyncExternalStore } from "react";

export type StillTone = "light" | "dark";

/** A picture of the map at one zoom, for one layout, in both tones. */
export type StillVariant = {
  layout: "phone" | "desktop";
  /** The app's zoom (256-pixel tiles, see map-view.ts). */
  zoom: number;
  /** Its size in CSS pixels, and where Norway's centre lies in it. */
  width: number;
  height: number;
  x: number;
  y: number;
  /** Its files' addresses, by tone and then by pixel density ("1", "2"). */
  files: Record<StillTone, Record<string, string>>;
};

/** What the head script reads: the pictures, and what decides the view. */
export type StillConfig = {
  /** Norway's box as the map frames it (`norwayBounds`), in world pixels at zoom 0. */
  box: [number, number, number, number];
  /** The layout the server drew (from the user agent): the still is for it alone. */
  phone: boolean;
  mobileQuery: string;
  /** Whether the build draws the base map (specs opt in by localStorage). */
  basemap: boolean;
  /** Settings kept in localStorage that change the map's first view: any set, no still. */
  off: string[];
  /** Where the map's last view is kept. */
  viewKey: string;
  /** How the desktop sidebar is sized (panel-resizer.tsx). */
  panel: { key: string; min: number; max: number; minMap: number; share: number; narrowest: number; widest: number };
  variants: StillVariant[];
  /** The map's ground in each tone, where the picture doesn't reach. */
  ground: Record<StillTone, string>;
};

/**
 * Phones: the list's sheet rests at this share of the window's height as
 * the map opens (explorer.tsx's middle snap point), and the map frames
 * Norway above it.
 */
export const stillSheet = 0.58;

/**
 * Where the map opens on Norway in a window, as the explorer frames it
 * (`showNorway` in project-map.tsx, `framing` in map-view.ts, the insets
 * from explorer.tsx): its zoom, on the half steps, and where Norway's
 * centre lies on screen. Self-contained, as it runs in the head script too.
 */
export function stillFraming(
  box: readonly number[],
  width: number,
  height: number,
  phone: boolean,
  /** The desktop sidebar's width. */
  panel: number,
) {
  const left = phone ? 16 : 16 + 8 + panel;
  const top = phone ? 64 : 16;
  const right = 16;
  const bottom = 16 + (phone ? Math.round(height * 0.58) : 0);
  const scale = Math.min((width - (left + right)) / (box[2] - box[0] || 1e-9), (height - (top + bottom)) / (box[3] - box[1] || 1e-9));
  let zoom = Math.log2(Math.max(scale, 1e-9));
  zoom = Math.round(zoom / 0.005) * 0.005;
  zoom = Math.floor(zoom / 0.5) * 0.5;
  zoom = Math.max(3, Math.min(19, zoom));
  return { zoom, x: width / 2 + (left - right) / 2, y: height / 2 + (top - bottom) / 2 };
}

/**
 * The head script: picks the still for this window, asks for its picture
 * and marks <html> (see above). Self-contained; the server writes it out
 * with its config and `stillFraming` (`stillScript` in server/map-still.ts).
 */
export function stillHead(config: StillConfig, framing: typeof stillFraming) {
  const root = document.documentElement;
  const read = (key: string) => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  };
  if (!config.basemap && read("planfri:basemap") !== "on") return;
  if (config.off.some((key) => read(key) === "1")) return;
  const width = innerWidth;
  const height = innerHeight;
  const phone = matchMedia(config.mobileQuery).matches;
  if (phone !== config.phone) return;
  let panel = 0;
  if (!phone) {
    const { key, min, max, minMap, share, narrowest, widest } = config.panel;
    const stored = Number(read(key));
    const wanted = stored > 0 ? stored : Math.round(Math.min(Math.max(width * share, narrowest), widest));
    panel = Math.round(Math.min(Math.max(wanted, min), Math.max(min, Math.min(max, width - minMap))));
  }
  const { zoom, x, y } = framing(config.box, width, height, phone, panel);
  // The view left last time opens instead: only the same view keeps the still.
  const stored = JSON.parse(read(config.viewKey) || "null") as { center: [number, number]; zoom: number } | null;
  if (stored) {
    const scale = 2 ** zoom;
    const [x0, y0, x1, y1] = config.box;
    const s = Math.sin((stored.center[0] * Math.PI) / 180);
    const atX = ((stored.center[1] + 180) / 360) * 256 * scale;
    const atY = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 256 * scale;
    // The map's centre lies at the middle of the window.
    const midX = ((x0 + x1) / 2) * scale + width / 2 - x;
    const midY = ((y0 + y1) / 2) * scale + height / 2 - y;
    if (Math.abs(stored.zoom - zoom) > 1e-6 || Math.hypot(atX - midX, atY - midY) > 1) return;
  }
  const variant = config.variants.find((each) => each.zoom === zoom && each.layout === (phone ? "phone" : "desktop"));
  if (!variant) return;
  // A phone's sheet covers the map's lower part: the picture reaches a
  // little under its top edge.
  const reach = phone ? Math.min(height, height - Math.round(height * 0.58) + 40) : height;
  if (x > variant.x || width - x > variant.width - variant.x || y > variant.y || reach - y > variant.height - variant.y) return;
  const theme = root.getAttribute("data-theme");
  const tone = (theme ? theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches) ? "dark" : "light";
  const files = variant.files[tone];
  const url = (devicePixelRatio > 1.3 ? files["2"] : files["1"]) || files["2"] || files["1"];
  // Asked for at once, as an image (a preload or a rule added to the head
  // would be among the elements React hydrates there).
  const image = new Image();
  image.fetchPriority = "high";
  image.src = url;
  const style = root.style;
  // The picture on whole device pixels: it was drawn on them, and at a
  // fraction of one it would be resampled, blurred.
  const ratio = devicePixelRatio || 1;
  const snap = (value: number) => Math.round(value * ratio) / ratio;
  style.setProperty("--still-x", `${x}px`);
  style.setProperty("--still-y", `${y}px`);
  style.setProperty("--still-left", `${snap(x - variant.x)}px`);
  style.setProperty("--still-top", `${snap(y - variant.y)}px`);
  style.setProperty("--still-width", `${variant.width}px`);
  style.setProperty("--still-height", `${variant.height}px`);
  style.setProperty("--still-image", `url("${url}")`);
  style.setProperty("--still-ground", config.ground[tone]);
  root.setAttribute("data-still-tone", tone);
  root.setAttribute("data-still-at", `${x},${y}`);
  root.setAttribute("data-still", String(zoom));
  // A window that changes size before the map is up is framed afresh by it.
  addEventListener("resize", function drop() {
    if (innerWidth === width && innerHeight === height) return;
    removeEventListener("resize", drop);
    root.removeAttribute("data-still");
    dispatchEvent(new Event("planfri-still"));
  });
}

// ---------------------------------------------------------------------------
// In the page, once it runs.

const event = "planfri-still";
const root = () => document.documentElement;

/** Whether the still shows: the map's canvas waits under it, hidden. */
export function stillOn() {
  return typeof document !== "undefined" && root().hasAttribute("data-still");
}

/** The view the still shows: its zoom, and where Norway's centre lies on screen. */
export function stillView() {
  if (!stillOn()) return null;
  const [x, y] = (root().getAttribute("data-still-at") ?? "").split(",").map(Number);
  const zoom = Number(root().getAttribute("data-still"));
  return [x, y, zoom].every(Number.isFinite) ? { zoom, x, y } : null;
}

/** The map's own groups are up: the still's hide, so they're never doubled. */
export function stillGroupsLive() {
  if (stillOn()) root().setAttribute("data-still-live", "");
}

let ending = 0;
/**
 * The map has drawn the still's view itself: its canvas fades in over the
 * still, which then goes. `fade` false, or with reduced motion, at once:
 * the map has moved, or won't draw the same view.
 */
export function endStill(fade: boolean, reduced: boolean) {
  if (!stillOn()) return;
  const done = () => {
    window.clearTimeout(ending);
    for (const name of ["data-still", "data-still-at", "data-still-tone", "data-still-live", "data-still-done"])
      root().removeAttribute(name);
    window.dispatchEvent(new Event(event));
  };
  if (!fade || reduced) return done();
  if (root().hasAttribute("data-still-done")) return;
  root().setAttribute("data-still-done", "");
  // Once the canvas has faded in (200ms, map-still.css).
  ending = window.setTimeout(done, 250);
}

function subscribe(onChange: () => void) {
  window.addEventListener(event, onChange);
  return () => window.removeEventListener(event, onChange);
}

/**
 * Whether the still is there: drawn by the server, kept as the page
 * hydrates, then only while it shows.
 */
export function useStillShown() {
  return useSyncExternalStore(subscribe, stillOn, () => true);
}
