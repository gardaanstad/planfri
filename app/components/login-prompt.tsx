"use client";
import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { CloseIcon } from "./icons";
import { safeReturnPath } from "../lib/account-rules";
import { cn } from "../lib/cn";
import { mobileQuery, instantInterface, useMediaQuery } from "../lib/media";
import { useBackgroundPush } from "../lib/background-push";
import { iconButton, textLink } from "../lib/ui";
import { BottomSheet, openedByKeyboard } from "./action-sheet";
import GoogleSignIn from "./google-sign-in";

/**
 * Logs a guest in. A drawer on phones, swiped closed like the others; a
 * small card over the page on desktop. Signing in returns to the page it
 * was asked from.
 */
export default function LoginPrompt({ onClose }: { onClose: () => void }) {
  const mobile = useMediaQuery(mobileQuery);
  const [next] = useState(() =>
    safeReturnPath(
      window.location.pathname + window.location.search + window.location.hash,
    ),
  );

  // Signing in happens elsewhere; a session change closes the prompt.
  useEffect(() => {
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) onClose();
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, [onClose]);

  return mobile ? (
    <SheetPrompt next={next} onClose={onClose} />
  ) : (
    <CardPrompt next={next} onClose={onClose} />
  );
}

function Content({ next }: { next: string }) {
  return (
    <>
      <div data-login-google="">
        <GoogleSignIn next={next} label="Logg inn med Google" />
      </div>
      <p className="mt-3 text-center text-xs leading-5 text-muted">
        E-posten din vises aldri.{" "}
        <Link href="/personvern" className={cn(textLink, "hover:text-ink")}>
          Personvern
        </Link>
      </p>
    </>
  );
}

function SheetPrompt({ next, onClose }: { next: string; onClose: () => void }) {
  const body = useRef<HTMLDivElement>(null);
  return (
    <BottomSheet
      label="Logg inn"
      title="Logg inn"
      scroller={body}
      onClose={onClose}
    >
      <div ref={body} data-login-prompt="" className="px-3 pt-1 pb-2">
        <Content next={next} />
      </div>
    </BottomSheet>
  );
}

function CardPrompt({ next, onClose }: { next: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const trigger = useRef<Element | null>(null);
  const closing = useRef(false);
  const releasePush = useBackgroundPush(true);

  useLayoutEffect(() => {
    const dialog = ref.current;
    trigger.current = document.activeElement;
    dialog?.showModal();
    // A click leaves focus on the prompt itself, so nothing looks chosen.
    if (openedByKeyboard(trigger.current))
      dialog?.querySelector<HTMLElement>("[data-login-google] button")?.focus();
    else dialog?.focus();
    return () => {
      dialog?.close();
      const target = trigger.current;
      if (target instanceof HTMLElement && target.isConnected)
        requestAnimationFrame(() => target.focus({ preventScroll: true }));
    };
  }, []);

  function close() {
    const dialog = ref.current;
    const panel = card.current;
    if (closing.current) return;
    closing.current = true;
    releasePush();
    if (!dialog || !panel || instantInterface()) return onClose();
    const options = { duration: 140, easing: "ease-in", fill: "forwards" as const };
    const out = panel.animate(
      [
        { opacity: 1, transform: "none" },
        { opacity: 0, transform: "translateY(6px) scale(0.98)" },
      ],
      options,
    );
    dialog.animate([{ opacity: 1 }, { opacity: 0 }], {
      ...options,
      pseudoElement: "::backdrop",
    });
    out.finished.then(onClose, onClose);
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby="login-prompt-title"
      data-login-prompt=""
      tabIndex={-1}
      className={cn(
        "m-auto w-[380px] max-w-[calc(100vw-32px)] overflow-visible border-0 bg-transparent p-0 text-ink outline-none",
        "backdrop:bg-scrim/33 backdrop:backdrop-blur-[4px] motion-safe:backdrop:animate-backdrop-in",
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
        ref={card}
        className="relative rounded-dialog border border-ink bg-surface p-6 shadow-dialog motion-safe:animate-dialog-enter"
      >
        <button
          type="button"
          className={cn(iconButton, "absolute top-2 right-2")}
          aria-label="Lukk"
          data-tooltip="Lukk"
          onClick={close}
        >
          <CloseIcon size={20} />
        </button>
        <h2 id="login-prompt-title" className="text-title pr-10">
          Logg inn
        </h2>
        <div className="mt-5">
          <Content next={next} />
        </div>
      </div>
    </dialog>
  );
}
