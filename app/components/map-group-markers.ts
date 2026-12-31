/**
 * The markers the map's groups stand as: a place's name with its projects'
 * count beside it (project-map.css). A place keeps its marker for as long as
 * it has a group, its count written anew as projects join and leave it.
 */
import type { ListProject, Point } from "../lib/data";
import { reducedMotion } from "../lib/media";
import { inMapGroup } from "../lib/places";
import type { ProjectMarks } from "./base-style";
import { element } from "./map-dom";
import type { MapSurface, SurfaceMarker } from "./map-surface";
import { pointOf, type XY } from "./map-view";

export type GroupMarker = {
  marker: SurfaceMarker;
  /** The place it's named after. */
  city: string;
  /** The places' names it stands for, kept off the base map. */
  hides: string[];
  /** Its projects' ids, in order. */
  ids: string[];
  /** Its box as the page last laid it out, once it has. */
  box: { width: number; height: number } | null;
};

const label = (count: number, city: string) => `${count} ${count === 1 ? "prosjekt" : "prosjekter"} ${inMapGroup(city)}`;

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
    onPress: (list: ListProject[], city: string) => void;
    /** The page has laid new ones out: their marks follow. */
    onSized: () => void;
  },
) {
  /** By their places. */
  const all = new Map<string, GroupMarker>();
  /** Those fading out. */
  const going = new Map<GroupMarker, number>();
  // Their sizes, as the page lays them out: measuring them as they're
  // made would have the page laid out there and then, in the middle of
  // the map's work, and again once it's done.
  const groupOf = new WeakMap<Element, GroupMarker>();
  const listOf = new WeakMap<Element, ListProject[]>();
  const sizes = new ResizeObserver((records) => {
    let changed = false;
    for (const { target, borderBoxSize } of records) {
      const group = groupOf.get(target);
      const size = borderBoxSize[0];
      if (!group || !size) continue;
      const box = { width: size.inlineSize, height: size.blockSize };
      // Off the page for now: as wide as it was.
      if (!box.width) continue;
      laidOut.set(written(group.city, group.ids.length), box);
      if (group.box?.width === box.width && group.box.height === box.height) continue;
      group.box = box;
      changed = true;
    }
    if (changed && map.alive()) onSized();
  });
  /** How large a pill was last laid out, by its name and its count's digits (they're all as wide): one made again needn't be measured. */
  const laidOut = new Map<string, NonNullable<GroupMarker["box"]>>();
  const written = (city: string, count: number) => `${city} ${String(count).length}`;
  const make = (city: string, list: ListProject[]): GroupMarker => {
    const ids = list.map(({ id }) => id);
    const inner = element("span", "", element("b", "", city), element("i", "", String(list.length)));
    const button = element("button", "project-cluster", inner);
    button.type = "button";
    button.setAttribute("aria-label", label(list.length, city));
    button.setAttribute("data-cluster", ids.join(" "));
    button.setAttribute("data-city", city);
    // Dozens over the country, a few of them in sight.
    const marker = map.marker(button, true);
    // Over the groups north of it, as markers stack.
    const lat = list.reduce((sum, project) => sum + project.center[0], 0) / list.length;
    button.style.zIndex = String(Math.round((90 - lat) * 100));
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      onPress(listOf.get(button)!, city);
    });
    listOf.set(button, list);
    const group: GroupMarker = { marker, city, hides: [], ids, box: laidOut.get(written(city, list.length)) ?? null };
    groupOf.set(inner, group);
    sizes.observe(inner);
    return group;
  };

  /** A place's group holding others than it did: the same element, its count written anew. */
  const recount = (group: GroupMarker, list: ListProject[]) => {
    const { city } = group;
    const button = group.marker.element;
    const before = group.ids.length;
    listOf.set(button, list);
    group.ids = list.map(({ id }) => id);
    button.setAttribute("data-cluster", group.ids.join(" "));
    if (before === list.length) return;
    button.querySelector("i")!.firstChild!.nodeValue = String(list.length);
    button.setAttribute("aria-label", label(list.length, city));
    group.box = laidOut.get(written(city, list.length)) ?? group.box;
  };

  return {
    /** The place's marker, at a spot on the world, made if there's none. */
    place(city: string, list: ListProject[], at: XY) {
      let group = all.get(city);
      if (!group) all.set(city, (group = make(city, list)));
      else if (listOf.get(group.marker.element) !== list) recount(group, list);
      group.marker.setAt(pointOf(at));
      return group;
    },
    drop(group: GroupMarker) {
      all.delete(group.city);
      const { marker } = group;
      sizes.unobserve(marker.element.firstElementChild!);
      if (!marker.element.isConnected || reducedMotion()) return marker.remove();
      // It fades where it stands, gliding with the map.
      marker.element.classList.add("is-going");
      marker.element.inert = true;
      going.set(group, window.setTimeout(() => (going.delete(group), marker.remove()), 140));
    },
    values: () => all.values(),
    /** Whether every one's size is known, of those on the page. */
    sized: () => [...all.values()].every((group) => group.box || !group.marker.element.isConnected),
    /** Their marks: wider than tall, each a row of squares its height. */
    marks: () =>
      [...all.values()].flatMap(({ marker, box }) => {
        if (!box?.height) return [];
        const [x, y] = map.project(marker.at());
        const steps = Math.max(1, Math.ceil(box.width / box.height));
        const span = box.width - box.height;
        return Array.from({ length: steps }, (_, index) =>
          markAt(map.unproject([x + (steps > 1 ? -span / 2 + (span * index) / (steps - 1) : 0), y]), box.height),
        );
      }),
    destroy() {
      for (const [{ marker }, timer] of going) {
        window.clearTimeout(timer);
        marker.remove();
      }
      sizes.disconnect();
      for (const { marker } of all.values()) marker.remove();
      all.clear();
    },
  };
}
