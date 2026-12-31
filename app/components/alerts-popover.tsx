"use client";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { cx } from "../lib/cn";
import { menuPopupFrame } from "../lib/ui";
import dynamic from "next/dynamic";
import type { FeedTarget } from "./activity-feed";
import { useDropdownShield } from "./dropdown-shield";
import { openedByKeyboard } from "./action-sheet";
import { useAuth } from "./auth-provider";

// The inbox itself, loaded (with its first page of alerts) as a pointer
// comes to the bell or a key to it.
const loadAlerts = () => import("./alert-list");
const AlertList = dynamic(loadAlerts, { ahead: true });
const prefetchAlerts = (user: string) =>
  void Promise.all([loadAlerts(), AlertList.load()]).then(([alerts]) => alerts.prefetchAlerts(user), () => {});

// Between the popup and the window's edges.
const edge = 8;

/**
 * Desktop: "Varsler" from the account's pill, a dropdown up from its button
 * holding the alerts (`AlertList` as a popup), as an inbox. A row opens its
 * project and closes it. Built as `FilterPopover` is, in the top layer over
 * `useDropdownShield`'s clear layer: a press outside only closes it, and the
 * button stays in reach, under the pointer, to close it again. The alerts
 * are fetched as the pointer comes to the button, so it opens at its size.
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
  const id = useId();
  const user = useAuth().user?.id ?? "";
  const button = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  // The rows mount as it opens, so opening marks them seen, and leave as
  // it closes.
  const [open, setOpen] = useState(false);
  const {
    shield,
    show: showShield,
    hide: hideShield,
  } = useDropdownShield(button, () => popover.current?.hidePopover());
  const opened = useRef(setOpen);
  useLayoutEffect(() => {
    opened.current = setOpen;
  });

  useEffect(() => {
    const element = popover.current;
    const anchor = button.current;
    if (!element || !anchor) return;
    // Over its button, their right edges lined up, inside the window.
    const place = () => {
      const rect = anchor.getBoundingClientRect();
      // Read before it shows, so from its style, not its box.
      const width = parseFloat(getComputedStyle(element).width);
      const left = Math.min(
        Math.max(rect.right - width, edge),
        window.innerWidth - width - edge,
      );
      const bottom = window.innerHeight - rect.top + 4;
      element.style.translate = `${Math.round(left)}px ${-Math.round(bottom)}px`;
      element.style.maxHeight = `${Math.round(
        Math.min(560, rect.top - 4 - edge),
      )}px`;
    };
    const onBeforeToggle = (event: Event) => {
      // The layer goes as it does: `toggle` comes a while after, and a press
      // meanwhile would be lost on it.
      if ((event as ToggleEvent).newState !== "open") return hideShield();
      // Its rows in this frame, so it shows at their height.
      flushSync(() => opened.current(true));
      place();
    };
    // The button opens it by hand, the layer first so it lands under it.
    // `popoverTarget` stays for its tie to the button: a press there isn't
    // a press outside.
    const onPress = (event: MouseEvent) => {
      event.preventDefault();
      if (element.matches(":popover-open")) return element.hidePopover();
      showShield();
      element.showPopover();
    };
    const onToggle = (event: Event) => {
      const isOpen = (event as ToggleEvent).newState === "open";
      if (!isOpen) opened.current(false);
      else if (openedByKeyboard(anchor))
        element.querySelector<HTMLElement>("button")?.focus();
    };
    element.addEventListener("beforetoggle", onBeforeToggle);
    element.addEventListener("toggle", onToggle);
    anchor.addEventListener("click", onPress);
    window.addEventListener("resize", place);
    return () => {
      anchor.removeEventListener("click", onPress);
      element.removeEventListener("beforetoggle", onBeforeToggle);
      element.removeEventListener("toggle", onToggle);
      window.removeEventListener("resize", place);
    };
  }, [showShield, hideShield]);

  return (
    <>
      <button
        ref={button}
        type="button"
        className={triggerClassName}
        aria-label={triggerLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        popoverTarget={id}
        // Held washed while open, as the menus' triggers are.
        data-popup-open={open || undefined}
        data-tooltip="Varsler"
        data-alerts-button=""
        data-press=""
        onPointerEnter={() => prefetchAlerts(user)}
        onFocus={() => prefetchAlerts(user)}
      >
        {trigger}
      </button>
      {shield}
      <div
        ref={popover}
        id={id}
        popover="auto"
        className="fixed inset-auto bottom-0 left-0 m-0 w-[380px] flex-col overflow-visible border-0 bg-transparent p-0 text-ink open:flex"
      >
        {open && (
          <div
            role="dialog"
            aria-label="Varsler"
            className={cx(
              menuPopupFrame,
              "flex min-h-0 min-w-52 flex-col overflow-hidden p-0",
            )}
            data-alerts-popup=""
          >
            <AlertList
              popup
              onOpen={(projectId, target) => {
                popover.current?.hidePopover();
                onOpen(projectId, target);
              }}
              onHover={onHover}
            />
          </div>
        )}
      </div>
    </>
  );
}
