/**
 * In development, an error thrown while rendering (or in an effect) shows
 * here instead of blanking the page: without a boundary, React unmounts the
 * whole document, and nothing short of a reload brings it back. Fast Refresh
 * retries a boundary that caught an error on the next edit, so the page comes
 * back by itself once the code works again. Production has its own
 * (page-error-boundary.tsx; docs/vite-migration.md, "Errors in the page").
 *
 * Styled inline, as the error may be in the stylesheets too.
 */
import { Component, Fragment, type ReactNode } from "react";

type State = { error: Error | null };

class Boundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div
        role="alert"
        style={{
          margin: 16,
          padding: 16,
          maxWidth: 880,
          border: "1px solid #e5484d",
          borderRadius: 8,
          background: "#fff5f5",
          color: "#3b0d0c",
          font: "13px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace",
        }}
      >
        <div style={{ fontWeight: 600, marginBottom: 4 }}>{error.message || error.name}</div>
        <div style={{ color: "#6b4645", marginBottom: 8 }}>
          This part of the page failed to render. It tries again after the next edit.{" "}
          <button
            type="button"
            onClick={() => this.setState({ error: null })}
            style={{ font: "inherit", textDecoration: "underline", background: "none", border: 0, padding: 0, color: "inherit", cursor: "pointer" }}
          >
            Try now
          </button>
        </div>
        {error.stack && (
          <details>
            <summary style={{ cursor: "pointer" }}>Stack</summary>
            <pre style={{ margin: "8px 0 0", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{error.stack}</pre>
          </details>
        )}
      </div>
    );
  }
}

export const DevErrorBoundary = import.meta.env.DEV ? Boundary : Fragment;
