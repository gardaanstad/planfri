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
 * framed in ink with a hatched band down its edge, a title and a few
 * words, its ✕ in a ruled cell. It stays until closed. Shown once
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
        <div className="border-b border-border py-4 max-md:py-3.5">
          {/* A note on the sheet: framed in ink, a band of hatching down its
              edge as a drawing flags a note, and its ✕ in a cell of its own
              as a title block's controls are. */}
          <section
            className={noteFrame}
            aria-labelledby="welcome-title"
          >
            <span aria-hidden="true" className={noteFlag} />
            <div className="min-w-0 flex-1 py-3 pr-3 pl-4 max-md:pl-3.5">
              <h2
                id="welcome-title"
                className="text-item leading-5.5 text-pretty text-ink"
              >
                Velkommen til Planfri
              </h2>
              <p className="mt-1 text-sm leading-5 text-pretty text-ink-soft">
                Følg byggeprosjekter i hele Norge. Listen viser det som er på
                kartet.
              </p>
            </div>
            <button
              type="button"
              className={cn(
                "grid w-11 shrink-0 place-items-center border-l border-ink text-muted",
                "hover:bg-surface-muted hover:text-ink pointer-coarse:active:bg-surface-muted",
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
