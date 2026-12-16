/**
 * In production, an error thrown while rendering, or in an effect, shows
 * here instead of blanking the page. The whole document is one React root
 * (web/entry-client.tsx): without a boundary, React unmounts all of it,
 * and the phone is left with an empty page until it's reloaded.
 *
 * A part of the page's code that failed to load (a page left open across a
 * deploy, a phone that lost the network) loads the page again at once,
 * once a minute at most (app/lib/page-errors.ts); offline, it waits for the
 * network. Anything else says so, with a button to load the page again.
 * The error goes to the server (`onCaughtError`, web/entry-client.tsx).
 */
import { Component, type ReactNode } from "react";
import { LoadingState } from "../app/components/empty-state";
import { primaryButton } from "../app/lib/ui";
import { isCodeError, reloadForCode } from "../app/lib/page-errors";

type State = {
  error: unknown;
  /** Loading the page again for its code. */
  reloading: boolean;
};

export class PageErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null, reloading: false };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error: error || new Error(String(error)) };
  }

  componentDidCatch(error: unknown) {
    if (reloadForCode(error)) return this.setState({ reloading: true });
    // Offline, it tries once the network is back.
    if (isCodeError(error) && !navigator.onLine)
      addEventListener("online", () => reloadForCode(error), { once: true });
  }

  render() {
    const { error, reloading } = this.state;
    if (!error) return this.props.children;
    if (reloading)
      return <LoadingState className="min-h-dvh flex-1 bg-canvas">Laster inn siden på nytt …</LoadingState>;
    const offline = isCodeError(error) && !navigator.onLine;
    return (
      <div
        role="alert"
        className="flex min-h-dvh flex-1 flex-col items-center justify-center bg-canvas px-6 text-center"
      >
        <h1 className="text-body font-medium text-ink">
          {offline ? "Du er uten nett" : "Noe gikk galt"}
        </h1>
        <p className="mt-2 mb-6 max-w-xs text-sm leading-6 text-muted">
          {offline
            ? "Siden trenger nett for å vise dette. Den lastes inn på nytt når du er på nett igjen."
            : "Siden stoppet. Last den inn på nytt for å fortsette."}
        </p>
        <button type="button" className={primaryButton} onClick={() => location.reload()}>
          Last inn på nytt
        </button>
      </div>
    );
  }
}
