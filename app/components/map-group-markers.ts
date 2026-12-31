/**
 * The markers the map's groups stand as: a count in a ring, or a place's
 * name with its count in one beside it (map-groups.css). One is kept while its group
 * holds the same projects and carries the same name.
 */
import type { ListProject, Point } from "../lib/data";
import { inMapGroup } from "../lib/places";
import type { ProjectMarks } from "./base-style";
import { element } from "./map-dom";
import { circleSize, ringOf } from "./map-groups";
import type { MapSurface, SurfaceMarker } from "./map-surface";
import { pointOf, type XY } from "./map-view";

export type GroupMarker = {
  marker: SurfaceMarker;
  /** The place it's named after, if a pill. */
  city: string | undefined;
  /** The places' names the pill stands for, kept off the base map. */
  hides: string[];
  /** Its ring as last set (`ringOf`). */
  ring: string;
  /** A circle's width and height; a pill's is read off the page. */
  size: number | null;
  /** A pill's box as the page last laid it out, once it has. */
  box: { width: number; height: number } | null;
};

const label = (count: number, city?: string) => {
  const projects = `${count} ${count === 1 ? "prosjekt" : "prosjekter"}`;
  return city ? `${projects} ${inMapGroup(city)}` : projects;
};

/** A square the base map's labels keep clear of. */
export const markAt = ([lat, lng]: Point, size: number): ProjectMarks["features"][number] => ({
  type: "Feature",
  geometry: { type: "Point", coordinates: [lng, lat] },
  properties: { size },
});

export function groupMarkers(
  map: MapSurface,
  {
    onPress,
    onSized,
  }: {
    onPress: (list: ListProject[], city: string | undefined) => void;
    /** The page has laid new pills out: their marks follow. */
    onSized: () => void;
  },
) {
  /** By their projects' ids, in order. */
  const all = new Map<string, GroupMarker>();
  // Pills' sizes, as the page lays them out: measuring them as they're
  // made would have the page laid out there and then, in the middle of
  // the map's work, and again once it's done.
  const pillOf = new WeakMap<Element, GroupMarker>();
  const sizes = new ResizeObserver((records) => {
    let changed = false;
    for (const { target, borderBoxSize } of records) {
      const group = pillOf.get(target);
      const size = borderBoxSize[0];
      if (!group || !size) continue;
      const box = { width: size.inlineSize, height: size.blockSize };
      // Off the page for now: as wide as it was.
      if (!box.width) continue;
      if (group.box?.width === box.width && group.box.height === box.height) continue;
      group.box = box;
      changed = true;
    }
    if (changed && map.alive()) onSized();
  });
  const make = (key: string, list: ListProject[], city: string | undefined): GroupMarker => {
    const count = String(list.length);
    const size = city ? null : circleSize(list.length);
    const inner = city ? element("span", "", element("b", "", city), element("i", "", count)) : element("span", "", count);
    const button = element("button", city ? "project-cluster is-named" : "project-cluster", inner);
    button.type = "button";
    if (size) button.style.width = button.style.height = `${size}px`;
    const ring = ringOf(list.map(({ status }) => status));
    button.style.setProperty("--ring", ring);
    button.setAttribute("aria-label", label(list.length, city));
    button.setAttribute("data-cluster", key);
    if (city) button.setAttribute("data-city", city);
    // Dozens over the country, a few of them in sight.
    const marker = map.marker(button, true);
    // Over the groups north of it, as markers stack.
    const lat = list.reduce((sum, project) => sum + project.center[0], 0) / list.length;
    button.style.zIndex = String(Math.round((90 - lat) * 100));
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      onPress(list, city);
    });
    const group: GroupMarker = { marker, city, hides: [], ring, size, box: null };
    if (city) {
      pillOf.set(inner, group);
      sizes.observe(inner);
    }
    return group;
  };

  return {
    /** The group's marker at a place on the world, made if there's none; one gaining or losing its place's name is made afresh, `lost` told. */
    place(key: string, list: ListProject[], city: string | undefined, at: XY, lost: (group: GroupMarker) => void) {
      let group = all.get(key);
      if (group && group.city !== city) {
        lost(group);
        this.drop(key);
        group = undefined;
      }
      if (!group) all.set(key, (group = make(key, list, city)));
      // The same projects, in another year: their statuses then.
      else {
        const ring = ringOf(list.map(({ status }) => status));
        if (ring !== group.ring) group.marker.element.style.setProperty("--ring", (group.ring = ring));
      }
      group.marker.setAt(pointOf(at));
      return group;
    },
    drop(key: string) {
      const group = all.get(key);
      if (!group) return;
      all.delete(key);
      sizes.unobserve(group.marker.element.firstElementChild!);
      group.marker.remove();
    },
    entries: () => all.entries(),
    values: () => all.values(),
    /** Whether every pill's size is known, of those on the page. */
    sized: () => [...all.values()].every((group) => !group.city || group.box || !group.marker.element.isConnected),
    /** Their marks: a circle's its size; a pill's, wider than tall, a row of squares its height. */
    marks: () =>
      [...all.values()].flatMap(({ marker, city, size, box }) => {
        if (!city) return [markAt(marker.at(), size ?? 0)];
        if (!box?.height) return [];
        const [x, y] = map.project(marker.at());
        const steps = Math.max(1, Math.ceil(box.width / box.height));
        const span = box.width - box.height;
        return Array.from({ length: steps }, (_, index) =>
          markAt(map.unproject([x + (steps > 1 ? -span / 2 + (span * index) / (steps - 1) : 0), y]), box.height),
        );
      }),
    destroy() {
      sizes.disconnect();
      for (const { marker } of all.values()) marker.remove();
      all.clear();
    },
  };
}
