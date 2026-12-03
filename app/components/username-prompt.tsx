"use client";
import { useLayoutEffect, useRef, useState } from "react";
import { loadAuthClient } from "../lib/session-store";
import { useBackgroundPush } from "../lib/background-push";
import { navigateWithFreshSession } from "../lib/auth-navigation";
import { cx } from "../lib/cn";
import { trackKeyboard } from "../lib/media";
import { textHover } from "../lib/ui";
import { useAuth } from "./auth-provider";
import UsernameForm, { currentPath } from "./username-form";

/**
 * Signed in without a username: one is chosen over the page before anything
 * else. A bottom sheet on phones, a card on desktop, with no way to close it
 * but signing out.
 */
export default function UsernamePrompt() {
  const { user } = useAuth();
  if (!user || user.username) return null;
  return <Prompt />;
}

function Prompt() {
  const ref = useRef<HTMLDialogElement>(null);
  const [signingOut, setSigningOut] = useState(false);
  const open = useRef(true);
  useBackgroundPush(true);
  useLayoutEffect(() => {
    const dialog = ref.current;
    open.current = true;
    dialog?.showModal();
    dialog?.querySelector<HTMLInputElement>("input")?.focus();
    // Phones: the sheet rides above the on-screen keyboard.
    const untrack = dialog ? trackKeyboard(dialog) : undefined;
    return () => {
      untrack?.();
      open.current = false;
      dialog?.close();
    };
  }, []);

  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    const result = await loadAuthClient()
      .then((authClient) => authClient.signOut())
      .catch(() => null);
    if (result && !result.error) navigateWithFreshSession(currentPath());
    else setSigningOut(false);
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby="username-prompt-title"
      data-username-prompt=""
      className={cx(
        "m-auto overflow-visible border-0 bg-transparent p-0 text-ink outline-none",
        "backdrop:bg-scrim/25 motion-safe:backdrop:animate-backdrop-in",
        "max-md:mb-(--keyboard,0px) max-md:w-full max-md:max-w-none",
        "md:w-[380px] md:max-w-[calc(100vw-32px)] md:backdrop:bg-scrim/33 md:backdrop:backdrop-blur-[4px]",
      )}
      onCancel={(event) => event.preventDefault()}
      // Browsers let a repeated Escape close it anyway; it opens again.
      onClose={(event) => {
        const dialog = event.currentTarget;
        if (open.current && dialog.isConnected) dialog.showModal();
      }}
    >
      <div
        className={cx(
          "bg-surface",
          "max-md:rounded-t-sheet max-md:border-t max-md:border-border max-md:px-4 max-md:pt-3.5 max-md:pb-[calc(12px+env(safe-area-inset-bottom))] max-md:shadow-bar max-md:motion-safe:animate-sheet-in",
          "md:rounded-dialog md:border md:border-border md:p-6 md:pb-4 md:shadow-dialog md:motion-safe:animate-dialog-enter",
        )}
      >
        {/* Phones: a drawer's title, without a grip, since it doesn't close. */}
        <h2
          id="username-prompt-title"
          className="text-title max-md:text-heading"
        >
          Hva skal vi kalle deg?
        </h2>
        <UsernameForm />
        <button
          type="button"
          disabled={signingOut}
          onClick={() => void signOut()}
          className={cx(
            // `textButton`, muted and small, a block of its own.
            "mx-auto mt-2 flex min-h-11 items-center justify-center gap-2 rounded-lg px-2 text-xs font-medium text-muted",
            "disabled:pointer-events-none disabled:opacity-45",
            textHover,
          )}
        >
          {signingOut ? "Logger ut …" : "Logg ut"}
        </button>
      </div>
    </dialog>
  );
}
