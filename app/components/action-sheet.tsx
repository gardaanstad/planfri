"use client";
import {
  createContext,
  use,
  useLayoutEffect,
  useRef,
  type ReactNode,
  type RefObject,
} from "react";
import { ChevronRight, X } from "lucide-react";
import { Radio } from "./choice-mark";
import { cx } from "../lib/cn";
import { reducedMotion, sheetLeave } from "../lib/media";
import { useBackgroundPush } from "../lib/background-push";
import { keyboardFocused, lockedCursor, unselectable } from "../lib/ui";
import { useSwipeDismiss } from "./use-swipe-dismiss";

/** Whether a sheet's trigger was reached by keyboard rather than a tap. */
export const openedByKeyboard = (trigger: Element | null) =>
  trigger instanceof HTMLElement && keyboardFocused(trigger);

export type SheetAction = {
  id: string;
  label: string;
  icon: ReactNode;
  onSelect: () => void;
  /** Greyed out for guests; choosing it tells them to log in. */
  locked?: boolean;
  pressed?: boolean;
  /** One choice of several, such as a map layer: a radio on the right. */
  selected?: boolean;
  /** Destroys something, such as deleting: in the danger colour. */
  danger?: boolean;
  /** Opens a page: a chevron after the label. */
  opens?: boolean;
  /** A switch: on or off, shown on the right. */
  checked?: boolean;
  /** Choosing it leaves the sheet open, as a switch one may flip back. */
  keepsOpen?: boolean;
  /** A second line under the label. */
  detail?: string;
  /** On the right, such as a count. */
  trailing?: ReactNode;
  /** Starts a new group, divided from the actions above. */
  divided?: boolean;
  /** Names the choices from here on, where they don't say of what. */
  heading?: string;
};

/**
 * The handle at the top of every sheet and drawer from a phone's bottom
 * edge. It darkens under a pointer over its strip (`group/handle`).
 * `data-sheet-grip` lets globals.css hide it where it can't be taken hold
 * of (the list at full height).
 */
export function SheetGrip() {
  return (
    <span
      aria-hidden="true"
      data-sheet-grip=""
      className="h-1 w-9 shrink-0 rounded-full bg-ink/15 transition-colors group-hover/handle:bg-ink/25 motion-reduce:transition-none"
    />
  );
}

/**
 * How much of a drawer's scrim shows. A swipe sets `--sheet-progress` on the
 * element holding the drawer (see `useSwipeDismiss`); registered, it doesn't
 * inherit, so it reaches the scrim as the fade worked out here.
 */
const scrimFade = "[--scrim-fade:calc(1-var(--sheet-progress))]";

/** A phone drawer's scrim, as the `<dialog>` holding it draws it. */
export const sheetBackdrop = `${scrimFade} backdrop:bg-scrim/25 backdrop:opacity-(--scrim-fade) motion-safe:backdrop:animate-backdrop-in`;

/**
 * The same scrim for a drawer held in a full-screen element rather than a
 * `<dialog>` (`ChoiceSelect`'s popover), drawn under its content.
 */
export const sheetScrim = `${scrimFade} before:absolute before:inset-0 before:bg-scrim/25 before:opacity-(--scrim-fade) motion-safe:before:animate-backdrop-in`;

/** A drawer's title, under its grip: what is being chosen or acted on. */
export const sheetTitle = "text-heading text-ink";
/**
 * From the grip down to a drawer's title: its capitals stand as far below
 * the drawer's top edge as they are in from its side.
 */
export const sheetTitleGap = "mt-0.5";

/** The track and knob of an on/off switch, for a row that is one. */
export function SwitchTrack({ on }: { on: boolean }) {
  return (
    <span
      className={cx(
        "flex h-5 w-8.5 shrink-0 items-center rounded-full p-0.5 transition-colors duration-150 motion-reduce:transition-none",
        on ? "bg-accent" : "bg-border-strong",
        // A row that can't be used: fainter.
        "[:disabled_&]:opacity-45 [[aria-disabled=true]_&]:opacity-45",
      )}
      aria-hidden="true"
    >
      <span
        className={cx(
          "size-4 rounded-full bg-surface shadow-xs transition-transform duration-150 motion-reduce:transition-none",
          on && "translate-x-3.5",
        )}
      />
    </span>
  );
}

/**
 * Slides a modal sheet down out of its `<dialog>`, or the full-screen element
 * holding it, as its scrim fades, then calls `done`; at once with reduced
 * motion. From where both are drawn: closed as it still comes in, it turns
 * back rather than jump up first. Returns what plays, for a holder that
 * stays mounted to let go of.
 */
export function slideSheetAway(
  holder: HTMLElement,
  panel: HTMLElement,
  done: () => void,
): Animation[] {
  if (reducedMotion()) {
    done();
    return [];
  }
  const pseudoElement = holder instanceof HTMLDialogElement ? "::backdrop" : "::before";
  // What draws the sheet coming in may be within `panel` (the filters').
  const moving = panel.getAnimations({ subtree: true }).find((animation) => animation instanceof CSSAnimation && animation.animationName === "sheet-in");
  const target = (moving?.effect as KeyframeEffect | undefined)?.target ?? panel;
  const drawn = new DOMMatrixReadOnly(getComputedStyle(target).transform).m42;
  const { opacity } = getComputedStyle(holder, pseudoElement);
  moving?.cancel();
  const out = panel.animate(
    [{ transform: `translateY(${drawn}px)` }, { transform: "translateY(100%)" }],
    sheetLeave,
  );
  const fade = holder.animate([{ opacity }, { opacity: 0 }], { ...sheetLeave, pseudoElement });
  out.finished.then(done, done);
  return [out, fade];
}

const SheetCloseContext = createContext<(then?: () => void) => void>((then) =>
  then?.(),
);

/** Closes the `BottomSheet` this is in, then runs `then`. */
export function useSheetClose() {
  return use(SheetCloseContext);
}

/**
 * Phones: a modal sheet along the bottom edge, named by `label` for screen
 * readers, like the filter menus and the login prompt. It swipes down to
 * close; inside it, `useSheetClose` slides it away first and then runs what
 * it is given, so focus is back on the trigger by then.
 */
export function BottomSheet({
  label,
  title,
  scroller,
  className,
  children,
  onClose,
}: {
  label: string;
  /** Shown under the grip. */
  title?: ReactNode;
  /** Its scrolling content; a swipe in it waits until it is at its top. */
  scroller: RefObject<HTMLElement | null>;
  className?: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const trigger = useRef<Element | null>(null);
  const closing = useRef(false);
  const releasePush = useBackgroundPush(true);

  useLayoutEffect(() => {
    const dialog = ref.current;
    trigger.current = document.activeElement;
    dialog?.showModal();
    // From the keyboard, focus goes to the first action; from a tap, to the
    // sheet itself, so no action looks chosen before one is.
    if (openedByKeyboard(trigger.current))
      dialog?.querySelector<HTMLElement>("[data-sheet-action]")?.focus();
    else dialog?.focus();
    return () => dialog?.close();
  }, []);

  // Swiped down, like the drawers; it has already slid away by then.
  useSwipeDismiss({
    enabled: true,
    sheet,
    scroller,
    backdrop: ref,
    onDismiss: () => close(undefined, false),
  });

  function close(then?: () => void, animate = true) {
    const dialog = ref.current;
    const panel = sheet.current;
    if (closing.current) return;
    closing.current = true;
    releasePush();
    const done = () => {
      dialog?.close();
      const target = trigger.current;
      if (target instanceof HTMLElement && target.isConnected)
        target.focus({ preventScroll: true });
      onClose();
      then?.();
    };
    if (!dialog || !panel || !animate) return done();
    slideSheetAway(dialog, panel, done);
  }

  return (
    <dialog
      ref={ref}
      aria-label={label}
      data-action-sheet=""
      // Its swipes are its own, not those of a drawer it opened from.
      data-base-ui-swipe-ignore=""
      tabIndex={-1}
      className={cx(
        "m-auto mb-0 w-full max-w-none overflow-visible border-0 bg-transparent p-0 text-ink outline-none",
        sheetBackdrop,
        unselectable,
      )}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div
        ref={sheet}
        className={cx(
          "flex flex-col rounded-t-sheet border-t border-border bg-surface px-2 pb-[calc(10px+env(safe-area-inset-bottom))] shadow-bar motion-safe:animate-sheet-in",
          // Taller than a phone held sideways: what it holds scrolls.
          "max-h-[calc(100dvh-24px)]",
          className,
        )}
      >
        <div className="flex shrink-0 flex-col items-center px-1 pt-2 pb-3">
          <SheetGrip />
          {title && (
            <h2 className={cx(sheetTitle, sheetTitleGap, "self-start px-2")}>{title}</h2>
          )}
        </div>
        <SheetCloseContext value={close}>{children}</SheetCloseContext>
      </div>
    </dialog>
  );
}

/** The wash under a row while a finger is on it, as list rows' hover. */
const rowPress =
  "pointer-coarse:active:bg-ink/[0.05] dark:pointer-coarse:active:bg-surface-muted/65";

/**
 * Phones: a modal list of actions in a `BottomSheet`. A drawer that asks a
 * question ends in `cancel`: a neutral "Avbryt" that only closes it.
 */
export default function ActionSheet({
  label,
  title,
  actions,
  cancel = false,
  onClose,
}: {
  label: string;
  /** Shown above the actions, as the filter sheets name theirs. */
  title?: string;
  actions: SheetAction[];
  /** Ends with "Avbryt", divided from the actions. */
  cancel?: boolean;
  onClose: () => void;
}) {
  const list = useRef<HTMLUListElement>(null);
  const all: SheetAction[] = cancel
    ? [
        ...actions,
        {
          id: "cancel",
          label: "Avbryt",
          icon: <X size={20} />,
          onSelect: () => {},
          divided: true,
        },
      ]
    : actions;
  return (
    <BottomSheet label={label} title={title} scroller={list} onClose={onClose}>
      <SheetActions actions={all} list={list} />
    </BottomSheet>
  );
}

function SheetActions({
  actions,
  list,
}: {
  actions: SheetAction[];
  list: RefObject<HTMLUListElement | null>;
}) {
  const close = useSheetClose();
  return (
    <ul ref={list} className="flex min-h-0 flex-col gap-0.5 overflow-y-auto overscroll-contain [&>li]:shrink-0">
      {actions.map((action) => (
        <li
          key={action.id}
          className={cx(action.divided && "mt-1.5 border-t border-border pt-1.5")}
        >
          {action.heading && (
            <p className="px-3 pt-1 pb-1 text-xs leading-4 text-muted" aria-hidden="true">
              {action.heading}
            </p>
          )}
          <button
            type="button"
            data-sheet-action={action.id}
            data-locked={action.locked || undefined}
            aria-label={
              action.locked ? `${action.label}, krever innlogging` : undefined
            }
            aria-pressed={action.pressed ?? action.selected}
            role={action.checked !== undefined ? "switch" : undefined}
            aria-checked={action.checked}
            className={cx(
              "flex min-h-12 w-full items-center gap-3 rounded-lg px-3 text-left text-body -outline-offset-2",
              "transition-colors duration-150 motion-reduce:transition-none",
              rowPress,
              lockedCursor,
              "[&>svg]:shrink-0",
              action.danger
                ? "text-danger [&>svg]:text-danger"
                : action.locked
                  ? "text-muted [&>svg]:text-muted/60"
                  : "[&>svg]:text-muted",
              action.selected && "font-medium",
            )}
            onClick={() =>
              action.keepsOpen ? action.onSelect() : close(action.onSelect)
            }
          >
            {action.icon}
            <span className="flex min-w-0 flex-1 flex-col">
              {action.opens ? (
                <span className="flex items-center gap-1">
                  {action.label}
                  <ChevronRight size={16} className="text-muted" aria-hidden="true" />
                </span>
              ) : (
                action.label
              )}
              {action.detail && (
                <span className="text-xs text-muted">{action.detail}</span>
              )}
            </span>
            {action.trailing}
            {action.checked !== undefined && (
              <SwitchTrack on={action.checked} />
            )}
            {action.selected !== undefined && (
              <Radio chosen={action.selected} large />
            )}
          </button>
        </li>
      ))}
    </ul>
  );
}
