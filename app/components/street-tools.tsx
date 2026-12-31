/** What the editors of a street's parts have besides their fields (street-fields.tsx): the way to the part on the map. */
import { Crosshair } from "lucide-react";
import { smallTool } from "../lib/ui";

/** Brings the map the project is drawn on to the part edited. */
export const ShowTool = ({ onPress }: { onPress: () => void }) => (
  <button type="button" className={smallTool} onClick={onPress} aria-label="Vis i kartet" data-tooltip="Vis i kartet" data-show-part>
    <Crosshair size={16} aria-hidden="true" />
  </button>
);
