"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { CloseIcon } from "./icons";
import {
  dismissWelcome,
  storedWelcomeDismissed,
  subscribeWelcome,
} from "../lib/explore-state";
import { cn } from "../lib/cn";
import { noteFlag, noteFrame } from "../lib/ui";
import { foldAway, useFoldAway } from "../lib/use-fold-away";

/**
 * The first visit's welcome, at the top of the list: a note on the sheet,
 * unframed, flagged by a hatched band down its edge, a title and a few
 * words, its ✕ a plain button at the top right. It stays until closed. Shown once
 * the browser says it hasn't been closed, unfolding into place the first
 * time; coming back to it from "Nytt", it's simply there. Closed, it
 * folds away.
 */
let unfolded = false;

export default function WelcomeRow() {
  const dismissed = useSyncExternalStore(
    subscribeWelcome,
    storedWelcomeDismissed,
    () => true,
  );
  const [unfold] = useState(() => !unfolded);
  useEffect(() => {
    if (!dismissed) unfolded = true;
  }, [dismissed]);
  const [closing, close] = useFoldAway(dismissWelcome);
  if (dismissed) return null;
  return (
    <div
      className={cn(
        "grid grid-rows-[1fr] opacity-100",
        unfold &&
          !closing &&
          "transition-[grid-template-rows,opacity] duration-320 ease-out-soft starting:grid-rows-[0fr] starting:opacity-0 motion-reduce:transition-none",
        closing && [foldAway.base, foldAway.closed],
      )}
      inert={closing}
      data-welcome=""
    >
      <div className="min-h-0 overflow-hidden">
        <div className="py-4 max-md:py-3.5">
          {/* A note on the sheet: a band of hatching down its edge, as a
              drawing flags a note, and its ✕ at the top right. */}
          <section
            className={cn(noteFrame, "relative")}
            aria-labelledby="welcome-title"
          >
            <span aria-hidden="true" className={noteFlag} />
            <div className="min-w-0 flex-1 pr-9 pl-3.5">
              <h2
                id="welcome-title"
                className="text-item leading-5.5 text-pretty text-ink"
              >
                Velkommen til Planfri
              </h2>
              <p className="mt-1 text-sm leading-5 text-pretty text-ink-soft">
                Kart over bygge- og samferdselsprosjekter i Norge: når de blir
                ferdige, hva de koster og hva som skjer nå.
              </p>
            </div>
            {/* 32px drawn, 44px to the touch. */}
            <button
              type="button"
              className={cn(
                "absolute -top-1.5 -right-2 grid size-8 place-items-center text-muted",
                "after:absolute after:-inset-1.5",
                "hover:bg-ink/[0.05] hover:text-ink pointer-coarse:active:bg-ink/[0.05]",
              )}
              aria-label="Lukk velkomsten"
              data-tooltip="Lukk"
              data-press=""
              onClick={close}
            >
              <CloseIcon size={16} aria-hidden="true" />
            </button>
          </section>
        </div>
      </div>
    </div>
  );
}
