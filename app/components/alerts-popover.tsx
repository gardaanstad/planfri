"use client";
import { useState, type ReactNode } from "react";
import { Popover } from "@base-ui/react/popover";
import { cn } from "../lib/cn";
import { menuPopup } from "../lib/ui";
import AlertList from "./alert-list";
import type { FeedTarget } from "./activity-feed";

/**
 * Desktop: "Varsler" from the account's pill, a dropdown up from its button
 * holding the alerts (`AlertList` as a popup), as an inbox. A row opens its
 * project and closes it. Modal as the menus are: a press outside only
 * closes it.
 */
export default function AlertsPopover({
  triggerClassName,
  triggerLabel,
  trigger,
  onOpen,
  onHover,
}: {
  triggerClassName: string;
  triggerLabel: string;
  trigger: ReactNode;
  onOpen: (projectId: string, target: FeedTarget) => void;
  onHover?: (id: string, hovering: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen} modal>
      <Popover.Trigger
        className={triggerClassName}
        aria-label={triggerLabel}
        data-tooltip="Varsler"
        data-alerts-button=""
      >
        {trigger}
      </Popover.Trigger>
      {/* Above the panels and sheets, as the menus' layer is. */}
      <Popover.Portal className="relative z-[1000]">
        <Popover.Positioner side="top" align="end" sideOffset={4}>
          <Popover.Popup
            className={cn(
              menuPopup,
              "flex max-h-[min(560px,calc(100dvh-120px))] w-[380px] flex-col overflow-hidden p-0",
            )}
            aria-label="Varsler"
            data-alerts-popup=""
          >
            <AlertList
              popup
              onOpen={(id, target) => {
                setOpen(false);
                onOpen(id, target);
              }}
              onHover={onHover}
            />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
