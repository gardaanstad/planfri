import { useCallback, useSyncExternalStore } from "react";
import { mobileQuery } from "../lib/media";
import type { MapSurface } from "./map-surface";
import { scaleBar } from "./map-view";

/** The scale bar, metric, under 80px, following the view as it zooms: drawn by itself, so the map's own component isn't each frame. */
export function ScaleBar({ surface, standby }: { surface: MapSurface; standby: boolean }) {
  const follow = useCallback(
    (changed: () => void) => {
      surface.on("zoom", changed);
      surface.on("moveend", changed);
      return () => {
        surface.off("zoom", changed);
        surface.off("moveend", changed);
      };
    },
    [surface],
  );
  const scale = useSyncExternalStore(follow, () => {
    // Not shown on phones (project-map.css).
    if (window.matchMedia(mobileQuery).matches) return "";
    const { width, label } = scaleBar(surface.view(), 80);
    return `${width}|${label}`;
  });
  const [width, label] = scale.split("|");
  return (
    <div className="map-scale" data-map-scale={standby ? undefined : ""} style={{ width: `${width || 0}px` }} aria-hidden="true">
      {label}
    </div>
  );
}
