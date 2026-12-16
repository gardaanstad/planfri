"use client";
import { Component, useEffect, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";

type Manager = {
  add(options: {
    id: string;
    title: string;
    type: string;
    timeout: number;
    actionProps?: { children: string; onClick: () => void };
  }): string;
  close(id: string): void;
};

type Options = {
  /** Offers "Angre"; the toast closes as it runs. */
  undo?: () => void;
  /** Offers another step, as `undo` does "Angre". */
  action?: { label: string; run: () => void };
  error?: boolean;
  /** Names something rather than confirming it: no check mark. */
  info?: boolean;
};

// The toasts' code loads after the page (see `Toaster`), and their provider
// starts listening in an effect after that, so a toast shown first would be
// lost. Until then, toasts wait here.
let manager: Manager | null = null;
let waiting: { id: string; show: (manager: Manager) => void }[] = [];
let nextId = 0;
let requestView = () => {};

/** Shows a short confirmation, or an error, from anywhere on the client. */
export function notify(
  message: string,
  { undo, action, error, info }: Options = {},
) {
  const id = `toast-${++nextId}`;
  const offer = undo ? { label: "Angre", run: undo } : action;
  const show = (manager: Manager) =>
    manager.add({
      id,
      title: message,
      type: error ? "error" : info ? "info" : "success",
      timeout: offer ? 8000 : error ? 7000 : info ? 3000 : 5000,
      actionProps: offer && {
        children: offer.label,
        onClick: () => {
          manager.close(id);
          offer.run();
        },
      },
    });
  if (manager) show(manager);
  else {
    waiting.push({ id, show });
    requestView();
  }
  return id;
}

/** Closes a toast `notify` showed, if it is still up. */
export function dismiss(id: string) {
  if (manager) manager.close(id);
  else waiting = waiting.filter((toast) => toast.id !== id);
}

/**
 * Puts the toasts back over a popover opened after them (a menu's phone
 * sheet), since the top layer stacks by order of opening.
 */
export function raiseToasts() {
  const viewport = document.querySelector<HTMLElement>(
    ".toast-viewport:popover-open",
  );
  if (!viewport) return;
  viewport.hidePopover();
  viewport.showPopover();
}

/** Called by the toasts' view once it listens; shows what waited. */
export function attachToasts(next: Manager) {
  manager = next;
  const queued = waiting;
  waiting = [];
  queued.forEach(({ show }) => show(next));
  return () => {
    manager = null;
  };
}

const ToastView = dynamic(() => import("./toast-view"), { ssr: false });

/**
 * Toasts' code loads on its own while the page is idle, not as anything is
 * asked for: should it fail (a deploy since the page came, a phone that
 * lost the network), the page goes without toasts rather than past its
 * error boundary (web/page-error-boundary.tsx), which would load it again
 * under the reader.
 */
class WithoutToasts extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/**
 * Renders every toast. Mounted once, in the root layout. Nothing shows until
 * a toast does, so their code loads once the page is idle, or at once for
 * the first toast.
 */
export function Toaster() {
  const [load, setLoad] = useState(false);
  useEffect(() => {
    requestView = () => setLoad(true);
    if (waiting.length) requestView();
    const start = () => {
      const idle = () => setLoad(true);
      const timer = setTimeout(
        () =>
          "requestIdleCallback" in window
            ? requestIdleCallback(idle, { timeout: 2000 })
            : idle(),
        4000,
      );
      return () => clearTimeout(timer);
    };
    let stop = () => {};
    const onLoad = () => (stop = start());
    if (document.readyState === "complete") onLoad();
    else window.addEventListener("load", onLoad, { once: true });
    return () => {
      window.removeEventListener("load", onLoad);
      stop();
      requestView = () => {};
    };
  }, []);
  return load ? (
    <WithoutToasts>
      <ToastView />
    </WithoutToasts>
  ) : null;
}
