import { Component, Suspense, type ReactNode } from "react";

/**
 * Shows a page while its file downloads, and explains it if that fails
 * (offline before the page was ever saved, or a broken connection) instead of
 * leaving a blank screen. `resetKey` (the path) clears the error on navigation.
 * The boundary itself stays mounted, so on a tab switch the router's
 * transition keeps the old tab on screen until the new one's file is in.
 */
export function PageBoundary({ resetKey, children }: { resetKey: string; children: ReactNode }) {
  return (
    <Catch resetKey={resetKey}>
      <Suspense fallback={<p className="page-loading hint" role="status">Loading…</p>}>{children}</Suspense>
    </Catch>
  );
}

type CatchProps = { resetKey: string; children: ReactNode };
type CatchState = { failed: boolean; key: string };

class Catch extends Component<CatchProps, CatchState> {
  state: CatchState = { failed: false, key: this.props.resetKey };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  static getDerivedStateFromProps(props: CatchProps, state: CatchState): Partial<CatchState> | null {
    return props.resetKey !== state.key ? { failed: false, key: props.resetKey } : null;
  }

  render() {
    if (!this.state.failed) return this.props.children;
    const offline = typeof navigator !== "undefined" && !navigator.onLine;
    return (
      <div className="card page-failed" role="alert">
        <h2>This page couldn&apos;t load</h2>
        <p>
          {offline
            ? "You're offline, and this page wasn't saved on this device yet. Open it once with a connection and it will work offline after that."
            : "Part of the page failed to download. Check the connection and try again."}
        </p>
        <button type="button" className="btn btn-primary" onClick={() => location.reload()}>
          Try again
        </button>
      </div>
    );
  }
}
