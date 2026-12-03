"use client";
import {
  createContext,
  use,
  useLayoutEffect,
  useRef,
  type ReactNode,
  type RefObject,
} from "react";
import { ChevronRightIcon, CloseIcon, LoginIcon } from "./icons-shared";
import { Radio } from "./choice-mark";
import { cx } from "../lib/cn";
import { sheetLeave, sheetMotion } from "../lib/media";
import { useBackgroundPush } from "../lib/background-push";
import { keyboardFocused, unselectable } from "../lib/ui";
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
  /** A square icon button beside the row, for a related action. */
  aside?: { id: string; label: string; icon: ReactNode; onSelect: () => void };
};

/**
 * The handle at the top of every sheet and drawer from a phone's bottom
 * edge: a short bar in the rule's ink, softened, sitting across the top
 * edge's rule, so it reads as the place to take hold. It keeps the 12px a grip has
 * under the edge, so what follows stands where it did.
 */
export function SheetGrip() {
  return (
    <span
      aria-hidden="true"
      data-sheet-grip=""
      className={[
        // Centred on the 1px rule above its box: 1px over it, 1px under.
        "relative z-10 -mt-[2px] mb-[11px] h-[3px] w-8 shrink-0",
        // The rule's ink, softened: a tab to take, not the darkest mark.
        "bg-ink/55",
      ].join(" ")}
    />
  );
}

/**
 * A sheet's head: its grip hung from the top edge, then its title, ruled
 * off below in ink as a panel's header is. Without a title, just the grip.
 */
export const sheetHead = "flex shrink-0 touch-none flex-col items-center";
/** The rule under a sheet's title, across the whole sheet. */
export const sheetHeadRuled = "border-b border-ink";

/**
 * A phone sheet's scrim, as the `<dialog>` holding it draws it. A swipe sets
 * `--sheet-progress` on the dialog (see `useSwipeDismiss`); registered, it
 * doesn't inherit, so it reaches the backdrop as the fade worked out here.
 */
export const sheetBackdrop =
  "[--scrim-fade:calc(1-var(--sheet-progress))] backdrop:scrim-dim backdrop:opacity-(--scrim-fade) sheet-motion:backdrop:animate-scrim-fade";

/** A drawer's title, under its grip: what is being chosen or acted on. */
export const sheetTitle = "text-heading text-ink";
/**
 * From the grip down to a drawer's title: its capitals stand as far below
 * the drawer's top edge as they are in from its side.
 */
export const sheetTitleGap = "mt-0.5";

/**
 * The track and knob of an on/off switch, for a row that is one: a square
 * knob 3px in from the track's frame all round, its run exactly the
 * track's. On, the track is solid ink with a paper knob at its end; off,
 * the frame in ink with a hollow knob, drawn in outline, at its start on
 * paper, so it reads as off at a glance without fading. No accent: the switch's state, not an
 * action.
 */
export function SwitchTrack({ on }: { on: boolean }) {
  return (
    <span
      className={cx(
        "flex h-5 w-9 shrink-0 items-center border border-ink p-[3px]",
        on ? "bg-ink" : "bg-surface",
        // A row that can't be used: fainter.
        "[:disabled_&]:opacity-45 [[aria-disabled=true]_&]:opacity-45",
      )}
      aria-hidden="true"
    >
      <span
        className={cx(
          "size-3",
          on ? "translate-x-4 bg-surface" : "border border-ink bg-transparent",
        )}
      />
    </span>
  );
}

/**
 * Slides a modal sheet down out of its `<dialog>` as its backdrop fades,
 * then calls `done`; at once with reduced motion.
 */
export function slideSheetAway(
  dialog: HTMLDialogElement,
  panel: HTMLElement,
  done: () => void,
) {
  if (!sheetMotion()) return done();
  const out = panel.animate(
    [{ transform: "none" }, { transform: "translateY(100%)" }],
    sheetLeave,
  );
  dialog.animate([{ opacity: 1 }, { opacity: 0 }], {
    ...sheetLeave,
    pseudoElement: "::backdrop",
  });
  out.finished.then(done, done);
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
      data-sheet-motion=""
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
        data-sheet-motion=""
        className={cx(
          "flex flex-col rounded-t-sheet border-t border-ink bg-surface px-2 pb-[calc(10px+env(safe-area-inset-bottom))] sheet-motion:animate-sheet-in",
          className,
        )}
      >
        <div
          className={cx(
            sheetHead,
            "-mx-2 px-3 pb-3",
            title && cx(sheetHeadRuled, "mb-1.5"),
          )}
        >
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
          icon: <CloseIcon size={20} />,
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
    <ul ref={list} className="flex flex-col gap-0.5">
      {actions.map((action) => (
        <li
          key={action.id}
          className={cx(
            action.aside && "flex items-center gap-1",
            action.divided && "mt-1.5 border-t border-border pt-1.5",
          )}
        >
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
                  <ChevronRightIcon size={16} className="text-muted" aria-hidden="true" />
                </span>
              ) : (
                action.label
              )}
              {action.detail && (
                <span className="text-xs text-muted">{action.detail}</span>
              )}
            </span>
            {action.trailing}
            {/* Locked for guests: using it asks them to log in. */}
            {action.locked && (
              <LoginIcon size={18} className="ml-auto text-muted/60" aria-hidden="true" />
            )}
            {action.checked !== undefined && (
              <SwitchTrack on={action.checked} />
            )}
            {action.selected !== undefined && (
              <Radio chosen={action.selected} large />
            )}
          </button>
          {action.aside && (
            <button
              type="button"
              data-sheet-action={action.aside.id}
              aria-label={action.aside.label}
              className={cx(
                "flex size-12 shrink-0 items-center justify-center rounded-lg text-muted -outline-offset-2",
                "transition-colors duration-150 motion-reduce:transition-none",
                rowPress,
              )}
              onClick={() => close(action.aside!.onSelect)}
            >
              {action.aside.icon}
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
