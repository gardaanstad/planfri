import { endStill, stillGroupsLive, stillOn, stillView } from "../lib/map-still";
import { reducedMotion } from "../lib/media";
import { norwayBox } from "./map-opening";
import type { MapSurface } from "./map-surface";
import { pointOf } from "./map-view";

const norwayMiddle = pointOf([(norwayBox[0] + norwayBox[2]) / 2, (norwayBox[1] + norwayBox[3]) / 2]);

/**
 * A map coming up under its still (lib/map-still.ts): it draws over it once
 * it has drawn the same view, its groups up; any other view, or a move off
 * it, ends the still at once.
 */
export function underStill(surface: MapSurface) {
  const onStill = () => {
    const still = stillView();
    if (!still || Math.abs(surface.zoom() - still.zoom) > 1e-6) return false;
    const [x, y] = surface.project(norwayMiddle);
    const { left, top } = surface.container.getBoundingClientRect();
    return Math.hypot(x + left - still.x, y + top - still.y) < 0.5;
  };
  const moved = () => {
    if (stillOn() && !onStill()) endStill(false, true);
  };
  moved();
  surface.on("move", moved);
  let groups = false;
  /** Shows the map, drawn before its groups were up. */
  let waiting: (() => void) | null = null;
  let late = 0;
  return {
    /** The view is drawn whole. */
    drawn() {
      if (!stillOn()) return;
      const end = () => {
        window.clearTimeout(late);
        waiting = null;
        endStill(true, reducedMotion());
      };
      if (groups) return end();
      // Painted first: the still's groups go with it.
      waiting = () => requestAnimationFrame(end);
      window.clearTimeout(late);
      late = window.setTimeout(end, 1000);
    },
    /** The map's own groups are up: the still's give way. */
    groupsUp() {
      stillGroupsLive();
      groups = true;
      waiting?.();
    },
    remove() {
      surface.off("move", moved);
      window.clearTimeout(late);
    },
  };
}
