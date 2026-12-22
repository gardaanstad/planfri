/** Where the map would be, in a browser that can't draw it: WebGL is off, or won't start any more. */
import { Map as MapIcon } from "lucide-react";
import EmptyState from "./empty-state";
import { cx } from "../lib/cn";

/** `docked`: over a phone's sheet, which lies over the map's lower half. */
export default function MapBlocked({ docked = false }: { docked?: boolean }) {
  return (
    <div className={cx("absolute inset-0 z-3 grid place-items-center bg-surface-muted px-6", docked && "max-md:pb-[45dvh]")} data-map-blocked="">
      <EmptyState
        level={2}
        icon={<MapIcon size={24} />}
        title="Kartet kan ikke vises her"
        description="Nettleseren får ikke startet WebGL, som kartet tegnes med. Prøv å laste siden på nytt, eller åpne den i en annen nettleser."
      />
    </div>
  );
}
