"use client";
/**
 * The map's controls, whichever engine draws it: Visninger (the modes) and
 * Kartlag (the base map and the overlays), each a dropdown on desktop and a
 * sheet on phones, the zoom buttons, and on a drawer the credits folded
 * behind a button. The map shell (map-shell.tsx) shows one
 * set over either engine, so they stay put as one takes over from the other.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Info, Layers, Minus, Plus, Telescope } from "lucide-react";
import { cx } from "../lib/cn";
import { mobileQuery, useMediaQuery } from "../lib/media";
import { mapControlButton, mapControlDivider, mapControls } from "../lib/ui";
import ActionSheet, { SwitchTrack, type SheetAction } from "./action-sheet";
import { Radio } from "./choice-mark";
import { useDropdownShield } from "./dropdown-shield";
import type { MapOverlay } from "./map-api";
import type { MapLayer } from "./base-style";

export const layerOptions: ReadonlyArray<{
  value: MapLayer;
  label: string;
  swatch: string;
}> = [
  {
    value: "standard",
    label: "Oversiktskart",
    swatch:
      "bg-[linear-gradient(32deg,#e0e9d4_0_35%,white_35%_45%,#e9e4d8_45%_65%,#d4e4e0_65%)] saturate-[0.3] dark:bg-[linear-gradient(32deg,#1d201e_0_35%,#3b3e3c_35%_45%,#252826_45%_65%,#161a1c_65%)]",
  },
  {
    value: "osm",
    label: "OpenStreetMap",
    swatch:
      "bg-[repeating-linear-gradient(-38deg,transparent_0_9px,#f7fabf_9px_12px,transparent_12px_22px),repeating-linear-gradient(40deg,#f2efe9_0_10px,#e8a7a3_10px_13px,#cdebb0_13px_25px)]",
  },
];

// Rows as in the other menus: a tint at once on hover, a radio by each layer.
const layerOptionButton = cx(
  "flex min-h-11 w-full items-center gap-2.5 rounded-lg px-1.5 py-1 text-left text-ui text-ink -outline-offset-2",
  "hover:bg-surface-muted focus-visible:bg-surface-muted aria-pressed:font-medium",
);
// A map layer's preview, or an overlay's icon in the same frame.
// (`cx` doesn't merge, so the background is the caller's: `bg-surface`
// under a swatch, `bg-surface-muted` behind an icon.)
const layerThumb =
  "flex h-8 w-10 shrink-0 items-center justify-center rounded-md border border-border";
// A part of an overlay: its icon unframed, its label under the overlay's.
const nestedThumb = "flex h-8 w-10 shrink-0 items-center justify-center text-muted";

type ControlsProps = {
  layer: MapLayer;
  onLayer: (layer: MapLayer) => void;
  overlays: MapOverlay[];
  modes: MapOverlay[];
  /** A preview's: tighter in the corner, zoom only. */
  compact?: boolean;
  /** A drawing map's: tighter in the corner. */
  draw?: boolean;
  onZoomIn: () => void;
  onZoomOut: () => void;
};

export function MapControls({ layer, onLayer, overlays, modes, compact = false, draw = false, onZoomIn, onZoomOut }: ControlsProps) {
  // Which of the controls' menus is open: Kartlag, or Visninger (the modes).
  const [openMenu, setOpenMenu] = useState<"layers" | "modes" | null>(null);
  const layersOpen = openMenu !== null;
  const setLayersOpen = useCallback((open: boolean) => setOpenMenu(open ? "layers" : null), []);
  const layerMenu = useRef<HTMLDivElement>(null);
  const layerButton = useRef<HTMLButtonElement>(null);
  const modeButton = useRef<HTMLButtonElement>(null);
  // Phones choose a layer from a sheet; the sheet minds its own focus.
  const mobile = useMediaQuery(mobileQuery);
  // Desktop: a dropdown as the others are (see dropdown.tsx). A clear layer
  // takes the pointer from all but the menu and its button, and a press on
  // it only closes the menu.
  const {
    shield: layerShield,
    show: showLayerShield,
    hide: hideLayerShield,
  } = useDropdownShield(openMenu === "modes" ? modeButton : layerButton, () => setLayersOpen(false));
  useLayoutEffect(() => {
    const popup = layerMenu.current;
    if (!layersOpen || mobile || !popup) return;
    // The layer first, so the menu lands over it in the top layer.
    showLayerShield();
    popup.showPopover();
    // Above the controls, their right edges lined up.
    const place = () => {
      const button = layerButton.current?.parentElement?.getBoundingClientRect();
      if (!button) return;
      popup.style.right = `${Math.round(window.innerWidth - button.right)}px`;
      popup.style.bottom = `${Math.round(window.innerHeight - button.top + 8)}px`;
    };
    place();
    popup
      .querySelector<HTMLButtonElement>('[aria-pressed="true"], [role="switch"]')
      ?.focus({ preventScroll: true });
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      if (popup.matches(":popover-open")) popup.hidePopover();
      hideLayerShield();
    };
  }, [layersOpen, openMenu, mobile, showLayerShield, hideLayerShield]);
  useEffect(() => {
    if (!layersOpen || mobile) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        (openMenu === "modes" ? modeButton : layerButton).current?.focus();
        setLayersOpen(false);
      }
    };
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, [layersOpen, mobile, openMenu, setLayersOpen]);

  const layerActions: SheetAction[] = [
    ...layerOptions.map(({ value, label, swatch }) => ({
      id: value,
      label,
      icon: <span className={cx(layerThumb, "bg-surface", swatch)} />,
      selected: layer === value,
      onSelect: () => onLayer(value),
      // The sheet stays open, so layers can be compared and overlays set.
      keepsOpen: true,
    })),
    ...overlays.map((overlay, index) => ({
      id: `overlay-${index}`,
      label: overlay.label,
      icon: (
        <span className={overlay.nested ? nestedThumb : cx(layerThumb, "bg-surface-muted")}>
          {overlay.icon}
        </span>
      ),
      checked: overlay.on,
      onSelect: overlay.onToggle,
      keepsOpen: true,
      divided: index === 0,
    })),
  ];
  const modeActions: SheetAction[] = modes.map((mode, index) => ({
    id: `mode-${index}`,
    label: mode.label,
    icon: <span className={cx(layerThumb, "bg-surface-muted")}>{mode.icon}</span>,
    checked: mode.on,
    onSelect: mode.onToggle,
  }));
  /** A menu's switch, as Kartlag's overlays and Visninger's modes list them. */
  const switchRow = (overlay: MapOverlay) => (
    <button
      type="button"
      key={overlay.label}
      role="switch"
      aria-checked={overlay.on}
      className={layerOptionButton}
      onClick={overlay.onToggle}
    >
      <span
        className={overlay.nested ? nestedThumb : cx(layerThumb, "bg-surface-muted")}
        aria-hidden="true"
      >
        {overlay.icon}
      </span>
      {overlay.label}
      <span className="mr-1 ml-auto">
        <SwitchTrack on={overlay.on} />
      </span>
    </button>
  );
  return (
    <div
      data-map-controls=""
      // On a drawer, a press here is not a swipe of it.
      data-base-ui-swipe-ignore=""
      className={cx(
        "absolute z-600 flex flex-col items-end gap-2 max-sm:gap-1.5",
        compact || draw
          ? "right-2 bottom-6 max-lg:right-2 max-sm:right-2 max-sm:bottom-6"
          : "right-4.5 bottom-10 max-lg:right-3.75 max-sm:right-3 max-sm:bottom-8",
      )}
    >
      {layersOpen && !compact && !mobile && layerShield}
      {layersOpen && !compact && !mobile && (
        <div
          // In the top layer, over the shield; placed by its button. No
          // motion: it's there as the mouse goes down. It stays open as
          // layers are chosen, so they can be compared.
          popover="manual"
          className="fixed inset-auto m-0 flex w-60 flex-col gap-0.5 overflow-visible rounded-xl border border-border bg-surface p-1.5 text-ui text-ink shadow-popover"
          ref={layerMenu}
          id="map-layer-options"
          role="group"
          aria-label={openMenu === "modes" ? "Visninger" : "Kartlag"}
          onBlur={(event) => {
            // Safari moves focus nowhere on a press, not to the pressed
            // option; presses outside land on the shield.
            if (
              event.relatedTarget &&
              !event.currentTarget.contains(event.relatedTarget) &&
              event.relatedTarget !== layerButton.current &&
              event.relatedTarget !== modeButton.current
            )
              setLayersOpen(false);
          }}
        >
          <span
            aria-hidden="true"
            className="px-2.5 pt-1.5 pb-1 text-body leading-5 font-semibold text-ink"
          >
            {openMenu === "modes" ? "Visninger" : "Kartlag"}
          </span>
          {openMenu === "modes" && modes.map(switchRow)}
          {openMenu === "layers" && layerOptions.map(({ value, label, swatch }) => (
            <button
              type="button"
              key={value}
              className={layerOptionButton}
              aria-pressed={layer === value}
              // The menu stays open, so layers can be compared.
              onClick={() => onLayer(value)}
            >
              <span className={cx(layerThumb, "bg-surface", swatch)} aria-hidden="true" />
              {label}
              <Radio chosen={layer === value} className="mr-1 ml-auto" />
            </button>
          ))}
          {openMenu === "layers" && overlays.length > 0 && (
            <>
              <hr className="-mx-1.5 my-1.5 border-border" />
              {overlays.map(switchRow)}
            </>
          )}
        </div>
      )}
      {layersOpen && !compact && mobile && (
        <ActionSheet
          label={openMenu === "modes" ? "Visninger" : "Kartlag"}
          title={openMenu === "modes" ? "Visninger" : "Kartlag"}
          actions={openMenu === "modes" ? modeActions : layerActions}
          onClose={() => setLayersOpen(false)}
        />
      )}
      <div className={mapControls} data-map-control-box="">
        {modes.length > 0 && !compact && (
          <>
            <button
              ref={modeButton}
              type="button"
              // As Kartlag: the menu opening is the response; the reach
              // takes in the hairline below.
              className={cx(
                mapControlButton,
                "after:-bottom-[7px]",
                !mobile && "aria-expanded:bg-surface-muted",
              )}
              aria-label="Visninger"
              aria-haspopup={mobile ? "dialog" : undefined}
              aria-expanded={openMenu === "modes"}
              aria-controls={openMenu === "modes" && !mobile ? "map-layer-options" : undefined}
              data-tooltip="Visninger"
              data-press=""
              onClick={() => setOpenMenu(openMenu === "modes" ? null : "modes")}
            >
              <Telescope size={20} aria-hidden="true" />
              {modes.some((mode) => mode.on) && (
                <span
                  className="absolute top-1 right-1 size-2.5 rounded-full border-2 border-surface bg-accent"
                  data-mode-on=""
                  aria-hidden="true"
                />
              )}
            </button>
            <hr className={mapControlDivider} />
          </>
        )}
        <button
          ref={layerButton}
          type="button"
          hidden={compact}
          // No press effect: the menu opening is the response. The reach
          // takes in the hairline below.
          className={cx(
            mapControlButton,
            "after:-bottom-[7px]",
            // Phones show no open state, the sheet covering the button.
            !mobile && "aria-expanded:bg-surface-muted",
          )}
          aria-label="Kartlag"
          aria-haspopup={mobile ? "dialog" : undefined}
          aria-expanded={openMenu === "layers"}
          aria-controls={openMenu === "layers" && !mobile ? "map-layer-options" : undefined}
          data-tooltip="Kartlag"
          // Opens and closes as the mouse goes down, as the other dropdowns.
          data-press=""
          onClick={() => setOpenMenu(openMenu === "layers" ? null : "layers")}
        >
          <Layers size={20} aria-hidden="true" />
          {overlays.some((overlay) => overlay.on && !overlay.quiet) && (
            <span
              className="absolute top-1 right-1 size-2.5 rounded-full border-2 border-surface bg-accent"
              data-overlay-on=""
              aria-hidden="true"
            />
          )}
        </button>
        {/* Touch zooms with two fingers: there, only Kartlag shows. */}
        {!compact && <hr className={cx(mapControlDivider, "pointer-coarse:hidden")} />}
        <button
          type="button"
          // Under the hairline, its reach takes in the gap above.
          className={cx(mapControlButton, !compact && "after:-top-1.5 pointer-coarse:hidden")}
          aria-label="Zoom inn"
          data-tooltip="Zoom inn"
          onClick={onZoomIn}
        >
          <Plus size={20} aria-hidden="true" />
        </button>
        <button
          type="button"
          className={cx(mapControlButton, !compact && "pointer-coarse:hidden")}
          aria-label="Zoom ut"
          data-tooltip="Zoom ut"
          onClick={onZoomOut}
        >
          <Minus size={20} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

/**
 * The map's credits on a drawer, opposite the controls just above it: in
 * line with them at the side, 8px clear of the drawer, folded behind a
 * button a tap opens. Moving the map folds them again (`onOpen(false)`).
 */
export function MapCredits({ attribution, open, onOpen }: { attribution: string; open: boolean; onOpen: (open: boolean) => void }) {
  return (
    <div
      className="absolute bottom-0 left-1 z-600"
      data-map-credits=""
      // On a drawer, a press here is not a swipe of it.
      data-base-ui-swipe-ignore=""
    >
      {/* Its 40px reaches 44px. */}
      <button
        type="button"
        className="relative grid size-10 place-items-center text-muted after:absolute after:-inset-0.5 hover:text-ink"
        aria-label="Kartkilder"
        data-tooltip="Kartkilder"
        aria-expanded={open}
        aria-controls={open ? "map-credits" : undefined}
        onClick={() => onOpen(!open)}
      >
        <span className="grid size-6 place-items-center rounded-full bg-surface/80">
          <Info size={16} aria-hidden="true" />
        </span>
      </button>
      {open && (
        <p
          id="map-credits"
          // Short of the controls; narrow phones wrap it.
          className="absolute top-1/2 left-full -translate-y-1/2 rounded-sm bg-surface/80 px-1.5 py-0.5 text-[9px] leading-tight w-max max-w-[calc(100vw-7.5rem)] text-muted [&_a]:text-muted"
          dangerouslySetInnerHTML={{ __html: attribution }}
        />
      )}
    </div>
  );
}
