import { useEffect, useState } from "react";
import { mobileQuery } from "../lib/media";
import type { MapSurface } from "./map-surface";
import { scaleBar } from "./map-view";

/** The scale bar, metric, under 80px, following the view as it zooms: drawn by itself, so the map's own component isn't each frame. */
export function ScaleBar({ surface, standby }: { surface: MapSurface; standby: boolean }) {
  const [scale, setScale] = useState(() => scaleBar(surface.view(), 80));
  useEffect(() => {
    const measure = () => {
      // Not shown on phones (project-map.css).
      if (window.matchMedia(mobileQuery).matches) return;
      const next = scaleBar(surface.view(), 80);
      setScale((now) => (now.width === next.width && now.label === next.label ? now : next));
    };
    surface.on("zoom", measure);
    surface.on("moveend", measure);
    return () => {
      surface.off("zoom", measure);
      surface.off("moveend", measure);
    };
  }, [surface]);
  return (
    <div className="map-scale" data-map-scale={standby ? undefined : ""} style={{ width: scale.width }} aria-hidden="true">
      {scale.label}
    </div>
  );
}
