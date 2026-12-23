import { Component, Suspense, type ReactNode } from "react";
import { messages, useT } from "../../i18n";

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
      <Suspense fallback={<Loading />}>{children}</Suspense>
    </Catch>
  );
}

function Loading() {
  return <p className="page-loading hint" role="status">{useT().loading}</p>;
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
    const m = messages();
    return (
      <div className="card page-failed" role="alert">
        <h2>{m.pageFailedTitle}</h2>
        <p>{offline ? m.pageFailedOffline : m.pageFailedNet}</p>
        <button type="button" className="btn btn-primary" onClick={() => location.reload()}>
          {m.tryAgain}
        </button>
      </div>
    );
  }
}
