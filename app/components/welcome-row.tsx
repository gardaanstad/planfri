"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { X } from "lucide-react";
import Link from "next/link";
import {
  dismissWelcome,
  storedWelcomeDismissed,
  subscribeWelcome,
} from "../lib/explore-state";
import { cx } from "../lib/cn";
import { developersPath, figuresPath } from "../lib/entries";
import { keyboardFocused, textLink } from "../lib/ui";
import { foldAway, useFoldAway } from "../lib/use-fold-away";

/**
 * The first visit's welcome, at the top of the list, laid out like a
 * project's row: a title and a few words on a row's hover wash in the
 * accent's soft tint, its ✕ at the top right. It stays until closed. The
 * server renders it for everyone, so a first visit has it in place from the
 * first paint; where it has been closed, a head script marks <html> and
 * globals.css hides it until hydration drops it (web/head.ts). Only when it
 * first appears after the page has loaded (the list mounting later) does it
 * unfold into place; coming back to it from "Nytt", it's simply there.
 * Closed, it folds away.
 */
let unfolded = false;

const noSubscription = () => () => {};

export default function WelcomeRow() {
  const dismissed = useSyncExternalStore(
    subscribeWelcome,
    storedWelcomeDismissed,
    () => false,
  );
  // False while hydrating what the server rendered: that's in place already.
  const mountedLater = useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
  const [unfold] = useState(() => mountedLater && !unfolded);
  useEffect(() => {
    if (!dismissed) unfolded = true;
  }, [dismissed]);
  const [closing, close] = useFoldAway(dismissWelcome);
  if (dismissed) return null;
  return (
    <div
      className={cx(
        closing
          ? [foldAway.base, foldAway.closed]
          : [
              "grid grid-rows-[1fr] opacity-100",
              unfold &&
                "transition-[grid-template-rows,opacity] duration-320 ease-out-soft starting:grid-rows-[0fr] starting:opacity-0 motion-reduce:transition-none",
            ],
      )}
      inert={closing}
      data-welcome=""
    >
      {/* Clips while it folds, reaching as far past the row as its wash
          does, so the wash keeps its rounded ends (overflow-clip-margin
          isn't in every browser). */}
      <div className="-mx-3 min-h-0 overflow-hidden px-3 max-md:-mx-2 max-md:px-2">
        <section
          className={cx(
            "relative isolate py-4 max-md:py-3",
            // A project row's hover wash, kept.
            "before:absolute before:inset-x-[-12px] before:inset-y-2 before:-z-1 before:rounded-xl before:bg-accent-soft max-md:before:inset-x-[-8px] max-md:before:inset-y-1",
          )}
          aria-labelledby="welcome-title"
        >
          <h2
            id="welcome-title"
            className="pr-8 text-item leading-5.5 text-pretty text-ink"
          >
            Velkommen til Planfri
          </h2>
          <p className="mt-1 text-sm leading-5 text-pretty text-ink-soft">
            Kart over bygge- og samferdselsprosjekter i Norge: når de blir
            ferdige, hva de koster og hva som skjer nå. Se{" "}
            <Link href={developersPath} className={cx("text-ink", textLink)}>
              hvem som bygger
            </Link>
            , eller{" "}
            <Link href={figuresPath} className={cx("text-ink", textLink)}>
              tall for hele landet
            </Link>
            .
          </p>
          <button
            type="button"
            className={cx(
              "absolute top-3 -right-1.5 inline-flex size-8 items-center justify-center rounded-lg text-muted",
              "after:absolute after:-inset-1.5",
              "hover:bg-ink/[0.06] hover:text-ink pointer-coarse:active:bg-ink/[0.06] max-md:top-2.5",
            )}
            aria-label="Lukk velkomsten"
            data-tooltip="Lukk"
            data-press=""
            onClick={() => {
              // Its button goes with it: from the keyboard, on to the list.
              if (keyboardFocused(document.activeElement))
                document.querySelector<HTMLElement>("[data-card-id] :is(a, button)")?.focus({ preventScroll: true });
              close();
            }}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </section>
      </div>
    </div>
  );
}
