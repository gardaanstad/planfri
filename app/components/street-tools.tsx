/**
 * What the editors of a street's parts have besides their fields
 * (street-fields.tsx): the way to the part on the map, and a drawing that
 * stays in sight over the fields of what's picked on it.
 */
import { useEffect, useRef } from "react";
import { Crosshair } from "lucide-react";
import { mobileQuery, reducedMotion, useMediaQuery } from "../lib/media";
import { smallTool } from "../lib/ui";

/** Brings the map the project is drawn on to the part edited. */
export const ShowTool = ({ onPress }: { onPress: () => void }) => (
  <button type="button" className={smallTool} onClick={onPress} aria-label="Vis i kartet" data-tooltip="Vis i kartet" data-show-part>
    <Crosshair size={16} aria-hidden="true" />
  </button>
);

/**
 * A drawing with something picked on it is low and sticks under the panel's
 * header (`closeDrawing`), over the fields of what's picked: how tall it is
 * then, in pixels, and its frame, brought back into sight as it's whole again.
 */
export function useCloseDrawing(close: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const height = useMediaQuery(mobileQuery) ? 180 : 220;
  const was = useRef(close);
  useEffect(() => {
    if (was.current === close) return;
    was.current = close;
    if (!close) ref.current?.scrollIntoView({ block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
  }, [close]);
  return { ref, height };
}
