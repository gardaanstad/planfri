"use client";
import { useEffect, useState } from "react";
import { endStill, useStillShown } from "../lib/map-still";
import "./map-groups.css";
import "./map-still.css";

/**
 * The map's still (lib/map-still.ts), under the map while it comes up: the
 * picture the head script picked, and the projects' marks for each zoom the
 * server drew (`marks`, from server/map-still.ts). In the browser the marks
 * are kept as the page brought them, never drawn again, and the still goes
 * once the map has drawn its view, or at once if the head script picked
 * none.
 */
export default function MapStill({ marks }: { marks?: string }) {
  const shown = useStillShown();
  const [html] = useState(
    () => marks ?? (typeof document === "undefined" ? "" : (document.querySelector("[data-map-still-marks]")?.innerHTML ?? "")),
  );
  // A map that never comes up (no WebGL, say) doesn't leave a picture of
  // one standing in for it.
  useEffect(() => {
    if (!shown) return;
    const late = window.setTimeout(() => endStill(false, true), 60_000);
    return () => window.clearTimeout(late);
  }, [shown]);
  if (!shown) return null;
  return (
    <div className="map-still" data-map-still="" aria-hidden="true">
      {/* For perf.ts: when the picture is painted. */}
      <div className="map-still-image" {...{ elementtiming: "map-still" }} />
      <div data-map-still-marks="" dangerouslySetInnerHTML={{ __html: html }} suppressHydrationWarning />
    </div>
  );
}
